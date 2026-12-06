import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { commitmentOf } from '@ghost/protocol/hash';
import { encodeMessage } from '@ghost/protocol/messages';
import type { FortuneRevealMessage, Message } from '@ghost/protocol/types';
import { insertFortune, updateFortune } from '@ghost/store/fortunes';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';
import { errorHandler } from './errors.js';
import { fortuneRouter } from './routes/fortunes.js';

const TOKEN = 'test-internal-token';
const GHOST = 'http://ghost.test';
const MIRROR = 'https://mirror.test';
const PAYMENT = '0.0.1@1764929110.000000000';
const HEX = 'a'.repeat(64);
const DEADLINE = '2026-12-06T10:07:31Z';

interface Call {
  path: string;
  body: Record<string, unknown>;
  headers: Record<string, string>;
}

let db: TestDb;
let ghostCalls: Call[];
let paywallCalls: number;
let ghost: (call: Call, signal: AbortSignal | undefined) => Response | Promise<Response>;
let mirror: (url: string) => Response;
let paywall: RequestHandler;

const sealedReply = (id: string, body: Record<string, unknown> = {}) =>
  Response.json({
    id,
    commitment: 'c41d',
    topicId: '0.0.4242',
    sequence: 125,
    consensusTimestamp: '1764929110.123456789',
    deadline: DEADLINE,
    ...body,
  });

const payWith = (): RequestHandler => (_req, res, next) => {
  paywallCalls += 1;
  res.locals.payment = { id: PAYMENT, payer: '0.0.123456', amountTinybar: '100000000', mode: 'x402' };
  next();
};

const freeWith = (): RequestHandler => (req, res, next) => {
  const buyer = (req.body as { buyer?: string }).buyer ?? null;
  res.locals.payment = { id: 'free-test', payer: buyer, amountTinybar: '0', mode: 'free' };
  next();
};

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await db.close();
});

afterEach(() => {
  vi.restoreAllMocks();
});

beforeEach(async () => {
  await db.pool.query('truncate fortunes, pending_refunds');
  ghostCalls = [];
  paywallCalls = 0;
  paywall = payWith();
  ghost = (call) => (call.path === '/fortunes' ? sealedReply(String(call.body.id)) : Response.json({ tx: '0.0.G@1' }));
  mirror = () => new Response(null, { status: 404 });
});

function fakeFetch(): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.href.startsWith(GHOST)) {
      const call: Call = {
        path: url.pathname,
        body: init?.body ? JSON.parse(String(init.body)) : {},
        headers: Object.fromEntries(new Headers(init?.headers)),
      };
      ghostCalls.push(call);
      return ghost(call, init?.signal ?? undefined);
    }
    if (url.href.startsWith(MIRROR)) return mirror(url.href);
    throw new Error(`unexpected fetch ${url.href}`);
  }) as typeof fetch;
}

function appWith(pay: RequestHandler = paywall, pool: Pool = db.pool) {
  const ctx: Ctx = {
    config: loadConfig({ GHOST_URL: GHOST, MIRROR_NODE_URL: MIRROR, INTERNAL_TOKEN: TOKEN, TOPIC_COMMITS: '0.0.4242' }),
    pool: () => pool,
    fetch: fakeFetch(),
  };
  const app = express();
  app.use(express.json());
  app.locals.ctx = ctx;
  app.use('/api', fortuneRouter(pay));
  app.use(errorHandler);
  return app;
}

const buy = (body: Record<string, unknown> = {}) => request(appWith()).post('/api/fortunes').send(body);

async function rows() {
  const { rows } = await db.pool.query<{ id: string; payment_tx: string }>('select id, payment_tx from fortunes order by id');
  return rows;
}

function keysDeep(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysDeep);
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => [k, ...keysDeep(v)]);
  }
  return [];
}

describe('POST /api/fortunes', () => {
  it('seals, stores the row and returns the commit reference without the claim', async () => {
    const res = await buy();
    expect(res.status).toBe(200);
    expect(res.body.id).toMatch(/^f-[0-9a-f]{8}$/);
    expect(res.body.deadline).toBe(DEADLINE);
    expect(res.body.commit.url).toBe('https://hashscan.io/testnet/topic/0.0.4242?s=125');
    expect(res.body.feeTinybar).toBe('100000000');
    expect(keysDeep(res.body).filter((k) => ['claim', 'text', 'plan'].includes(k))).toEqual([]);
    expect(await rows()).toEqual([{ id: res.body.id, payment_tx: PAYMENT }]);
  });

  it('sends speed as a 600 s horizon and the default as 86400 s', async () => {
    await buy({ horizon: 'speed' });
    await buy();
    expect(ghostCalls.map((c) => c.body.horizonSeconds)).toEqual([600, 86400]);
  });

  it('rejects an unknown horizon before the paywall and ghost', async () => {
    const res = await buy({ horizon: 'week' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_HORIZON');
    expect(paywallCalls).toBe(0);
    expect(ghostCalls).toEqual([]);
  });

  it('rejects a malformed buyer before the paywall', async () => {
    const res = await buy({ buyer: 'alice' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_PLAYER');
    expect(paywallCalls).toBe(0);
  });

  it('sends the internal token to ghost', async () => {
    await buy();
    expect(ghostCalls[0]?.headers['x-internal-token']).toBe(TOKEN);
  });

  it('never calls ghost when the paywall refuses', async () => {
    const unpaid: RequestHandler = (_req, res) => {
      res.status(402).json({ x402Version: 1, error: 'payment required', accepts: [] });
    };
    const res = await request(appWith(unpaid)).post('/api/fortunes').send({});
    expect(res.status).toBe(402);
    expect(ghostCalls).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it.each([
    ['ghost answers 423', () => new Response('{}', { status: 423 })],
    ['ghost answers 500', () => new Response('{}', { status: 500 })],
    ['ghost sends non-JSON', () => new Response('not json', { status: 200 })],
    ['ghost sends a mismatched id', () => sealedReply('f-00000001')],
  ])('returns 503 and stores no row when %s', async (_label, reply) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => (call.path === '/fortunes' ? reply() : Response.json({ tx: '0.0.G@1' }));
    const res = await buy();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(await rows()).toEqual([]);
  });

  it('gives 503 when ghost hangs past 5 s', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call, signal) =>
      call.path === '/fortunes'
        ? new Promise((_resolve, reject) => {
            signal?.addEventListener('abort', () => reject(signal.reason));
          })
        : Response.json({ tx: '0.0.G@1' });
    const res = await buy();
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(ghostCalls.filter((c) => c.path === '/refunds')).toHaveLength(1);
    expect(await rows()).toEqual([]);
  }, 10_000);

  it.each([
    ['423', 423],
    ['500', 500],
  ])('requests one fortune_seal_failed refund when ghost answers %s after payment', async (_label, status) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status }) : Response.json({ tx: '0.0.G@1' }));
    const res = await buy();
    expect(res.status).toBe(503);
    const refunds = ghostCalls.filter((c) => c.path === '/refunds');
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.body).toMatchObject({ reason: 'fortune_seal_failed', roundId: expect.stringMatching(/^f-[0-9a-f]{8}$/) });
    expect(refunds[0]?.body.roundId).toBe(ghostCalls.find((c) => c.path === '/fortunes')?.body.id);
    expect(refunds[0]?.headers['x-internal-token']).toBe(TOKEN);
  });

  it('refunds the paying account and amount, never the caller-supplied buyer', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 423 }) : Response.json({ tx: '0.0.G@1' }));
    await buy({ buyer: '0.0.666' });
    const refunds = ghostCalls.filter((c) => c.path === '/refunds');
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.body).toMatchObject({ account: '0.0.123456', amountTinybar: '100000000' });
  });

  it('sends no refund in free mode when ghost is paused, and says no payment was taken', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 423 }) : Response.json({ tx: '0.0.G@1' }));
    const res = await request(appWith(freeWith())).post('/api/fortunes').send({ buyer: '0.0.666' });
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain('No payment was taken');
    expect(ghostCalls.filter((c) => c.path === '/refunds')).toEqual([]);
    expect(await rows()).toEqual([]);
  });

  it('sends no refund when a paid request has no payer to refund', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 500 }) : Response.json({ tx: '0.0.G@1' }));
    const noPayer: RequestHandler = (_req, res, next) => {
      res.locals.payment = { id: PAYMENT, payer: null, amountTinybar: '100000000', mode: 'x402' };
      next();
    };
    const res = await request(appWith(noPayer)).post('/api/fortunes').send({ buyer: '0.0.666' });
    expect(res.status).toBe(503);
    expect(ghostCalls.filter((c) => c.path === '/refunds')).toEqual([]);
    expect(res.body.error.message).toContain('did not go through');
  });

  it('retries a failing refund and does not claim one is under way', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => {
      if (call.path === '/fortunes') return new Response('{}', { status: 423 });
      if (call.path === '/refunds') return new Response('{}', { status: 500 });
      return Response.json({ tx: '0.0.G@1' });
    };
    const res = await buy();
    expect(res.status).toBe(503);
    expect(ghostCalls.filter((c) => c.path === '/refunds')).toHaveLength(3);
    expect(res.body.error.message).toContain('did not go through');
    expect(res.body.error.message).not.toContain('is being refunded');
    expect(res.body.error.hint).toContain('Contact support');
    expect(await rows()).toEqual([]);
  });

  it('treats a refund call that rejects the same as a 500', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    ghost = (call) => {
      if (call.path === '/fortunes') return new Response('{}', { status: 500 });
      if (call.path === '/refunds') throw new Error('socket hang up');
      return Response.json({ tx: '0.0.G@1' });
    };
    const res = await buy();
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain('did not go through');
    expect(res.body.error.message).not.toContain('is being refunded');
  });

  it('refunds once and returns 503 when the store fails after the seal', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const brokenPool = { query: async () => Promise.reject(new Error('db down')) } as unknown as Pool;
    const res = await request(appWith(paywall, brokenPool)).post('/api/fortunes').send({});
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(ghostCalls.filter((c) => c.path === '/fortunes')).toHaveLength(1);
    const refunds = ghostCalls.filter((c) => c.path === '/refunds');
    expect(refunds).toHaveLength(1);
    expect(refunds[0]?.body).toMatchObject({ reason: 'fortune_seal_failed', account: '0.0.123456' });
    expect(refunds[0]?.body.roundId).toBe(ghostCalls.find((c) => c.path === '/fortunes')?.body.id);
  });

  it('returns 409 PAYMENT_REPLAYED when the payment already has a fortune', async () => {
    expect((await buy()).status).toBe(200);
    const again = await request(appWith(payWith())).post('/api/fortunes').send({});
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(await rows()).toHaveLength(1);
  });
});

describe('GET /api/fortunes/:id', () => {
  it('returns 404 FORTUNE_NOT_FOUND on an empty store', async () => {
    const lookup = vi.fn(mirror);
    mirror = lookup;
    const res = await request(appWith()).get('/api/fortunes/f-00000000');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('FORTUNE_NOT_FOUND');
    expect(res.body.error.hint).toBe('Check the link you were given, or buy a new fortune.');
    expect(lookup).not.toHaveBeenCalled();
  });

  it.each(['verified', 'tampered', 'missing quote'] as const)('recovers a sale with %s historical evidence without writing a fortune row', async (variant) => {
    const id = 'f-5b859949';
    const opensAt = '2026-12-06T10:00:00Z';
    const plan = { asset: 'ETH', cmp: 'lt' as const, threshold: '3400.00', deadline: DEADLINE, text: 'ETH will stay below $3,400.' };
    const row = (sequence: number, seconds: number, message: Message) => ({
      sequence_number: sequence,
      consensus_timestamp: `${seconds}.000000000`,
      message: Buffer.from(encodeMessage(message)).toString('base64'),
    });
    const closed = Date.parse(DEADLINE) / 1000;
    const commits = [
      row(24, Date.parse(opensAt) / 1000 - 1, {
        v: 1, type: 'commit', game: 'fortune', id, ghost: 'moth.ghost-run.eth', opensAt,
        closesAt: DEADLINE, commitment: await commitmentOf(plan, HEX),
      }),
      row(29, closed + 1, { v: 1, type: 'reveal', game: 'fortune', id, plan, salt: variant === 'tampered' ? 'b'.repeat(64) : HEX }),
    ];
    const rounds = [row(59, closed + 2, { v: 1, type: 'result', id, status: 'ok', hit: true, price: '3380.12' })];
    if (variant !== 'missing quote') {
      rounds.unshift(row(58, closed + 1, {
        v: 1, type: 'quote', id, phase: 'close', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC',
        amountIn: '1000000000000000000', amountOut: '3380120000', quoteId: 'fortune-quote', requestedAt: DEADLINE,
      }));
    }
    await db.pool.query(
      "insert into ledger (seq, consensus_ts, kind, source, amount_tinybar, ref) values (9999, $1, 'revenue', 'fortune', 100000000, $2)",
      [`${closed}.000000000`, id],
    );
    try {
      const lookup = vi.fn((url: string) => Response.json({ messages: url.includes('/0.0.4242/') ? commits : rounds }));
      mirror = lookup;
      const app = appWith();
      const res = await request(app).get(`/api/fortunes/${id}`);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ id, deadline: DEADLINE, commit: { sequence: 24 } });
      if (variant === 'tampered') {
        expect(res.body).toMatchObject({ state: 'sealed', reveal: null, outcome: null });
      } else {
        expect(res.body).toMatchObject({ state: 'revealed', reveal: { plan, salt: HEX, ref: { sequence: 29 } } });
        if (variant === 'verified') {
          expect(res.body.outcome).toMatchObject({ hit: true, price: '3380.12', ref: { sequence: 59 }, closeQuote: { ref: { sequence: 58 } } });
        } else {
          expect(res.body.outcome).toBeNull();
        }
      }
      expect((await request(app).get(`/api/fortunes/${id}`)).body).toEqual(res.body);
      expect(lookup).toHaveBeenCalledTimes(2);
      expect(await rows()).toEqual([]);
      expect(ghostCalls).toEqual([]);
    } finally {
      await db.pool.query('delete from ledger where seq = 9999');
    }
  });

  it('shows a sealed fortune with null reveal and outcome', async () => {
    await insertFortune(db.pool, {
      id: 'f-1a2b3c4d',
      buyer_account: null,
      payment_tx: PAYMENT,
      commit_seq: '125',
      commit_ts: '1764929110.123456789',
      deadline: new Date(DEADLINE),
    });
    const res = await request(appWith()).get('/api/fortunes/f-1a2b3c4d');
    expect(res.status).toBe(200);
    expect(Object.keys(res.body)).toEqual(['id', 'state', 'deadline', 'commit', 'reveal', 'outcome']);
    expect(res.body).toEqual({
      id: 'f-1a2b3c4d',
      state: 'sealed',
      deadline: DEADLINE,
      commit: {
        topicId: '0.0.4242',
        sequence: 125,
        consensusTimestamp: '1764929110.123456789',
        url: 'https://hashscan.io/testnet/topic/0.0.4242?s=125',
      },
      reveal: null,
      outcome: null,
    });
  });

  it('shows a void fortune with null reveal and outcome', async () => {
    await insertFortune(db.pool, {
      id: 'f-2b3c4d5e',
      buyer_account: null,
      payment_tx: PAYMENT,
      commit_seq: '126',
      commit_ts: '1764929110.123456789',
      deadline: new Date(DEADLINE),
    });
    await updateFortune(db.pool, 'f-2b3c4d5e', { status: 'void' });
    const res = await request(appWith()).get('/api/fortunes/f-2b3c4d5e');
    expect(res.body).toMatchObject({ state: 'void', reveal: null, outcome: null });
  });

  it('shows a revealed fortune with the reveal read from the mirror and the outcome', async () => {
    await insertFortune(db.pool, {
      id: 'f-3c4d5e6f',
      buyer_account: null,
      payment_tx: PAYMENT,
      commit_seq: '127',
      commit_ts: '1764929110.123456789',
      deadline: new Date(DEADLINE),
    });
    const close = { price: '3380.12', quoteId: 'q-1', ref: null };
    await updateFortune(db.pool, 'f-3c4d5e6f', { status: 'revealed', reveal_seq: '128', close_quote: close, outcome: 'hit' });
    const plan = { asset: 'ETH', cmp: 'lt' as const, threshold: '3400.00', deadline: DEADLINE, text: 'secret claim' };
    const message: FortuneRevealMessage = { v: 1, type: 'reveal', game: 'fortune', id: 'f-3c4d5e6f', plan, salt: HEX };
    mirror = (url) => {
      expect(url).toContain('/api/v1/topics/0.0.4242/messages/128');
      return Response.json({
        sequence_number: 128,
        consensus_timestamp: '1764929200.000000001',
        message: Buffer.from(encodeMessage(message)).toString('base64'),
      });
    };
    const res = await request(appWith()).get('/api/fortunes/f-3c4d5e6f');
    expect(res.status).toBe(200);
    expect(res.body.state).toBe('revealed');
    expect(res.body.reveal).toEqual({
      plan,
      salt: HEX,
      ref: {
        topicId: '0.0.4242',
        sequence: 128,
        consensusTimestamp: '1764929200.000000001',
        url: 'https://hashscan.io/testnet/topic/0.0.4242?s=128',
      },
    });
    expect(res.body.outcome).toEqual({ hit: true, price: '3380.12', closeQuote: close, ref: null });
  });

  it('shows a revealed fortune with no scored outcome as outcome null', async () => {
    await insertFortune(db.pool, {
      id: 'f-5e6f7081',
      buyer_account: null,
      payment_tx: PAYMENT,
      commit_seq: '131',
      commit_ts: '1764929110.123456789',
      deadline: new Date(DEADLINE),
    });
    await updateFortune(db.pool, 'f-5e6f7081', { status: 'revealed', reveal_seq: '132' });
    const plan = { asset: 'ETH', cmp: 'lt' as const, threshold: '3400.00', deadline: DEADLINE, text: 'secret claim' };
    const message: FortuneRevealMessage = { v: 1, type: 'reveal', game: 'fortune', id: 'f-5e6f7081', plan, salt: HEX };
    mirror = () =>
      Response.json({
        sequence_number: 132,
        consensus_timestamp: '1764929200.000000001',
        message: Buffer.from(encodeMessage(message)).toString('base64'),
      });
    const res = await request(appWith()).get('/api/fortunes/f-5e6f7081');
    expect(res.status).toBe(200);
    expect(res.body.state).toBe('revealed');
    expect(res.body.reveal.plan).toEqual(plan);
    expect(res.body.outcome).toBeNull();
  });

  it('returns 503 when the reveal cannot be read from the mirror', async () => {
    await insertFortune(db.pool, {
      id: 'f-4d5e6f70',
      buyer_account: null,
      payment_tx: PAYMENT,
      commit_seq: '129',
      commit_ts: '1764929110.123456789',
      deadline: new Date(DEADLINE),
    });
    await updateFortune(db.pool, 'f-4d5e6f70', { status: 'revealed', reveal_seq: '130' });
    const res = await request(appWith()).get('/api/fortunes/f-4d5e6f70');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
  });
});

describe('failed seal refunds are kept until ghost accepts them', () => {
  const pending = async () =>
    (await db.pool.query<{ payment_tx: string; payer: string | null; ref: string; amount_tinybar: string; status: string; attempts: number; last_error: string | null }>(
      'select payment_tx, payer, ref, amount_tinybar, status, attempts, last_error from pending_refunds order by id',
    )).rows;
  const refunds = () => ghostCalls.filter((c) => c.path === '/refunds');
  const sealDown = (refund: () => Response) => {
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 423 }) : refund());
  };

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  it('marks the row done when the refund lands', async () => {
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 423 }) : Response.json({ tx: '0.0.G@1' }));
    const res = await buy();
    expect(res.status).toBe(503);
    expect(res.body.error.message).toContain('is being refunded');
    expect(await pending()).toEqual([
      expect.objectContaining({ payment_tx: PAYMENT, payer: '0.0.123456', amount_tinybar: '100000000', status: 'done', last_error: null }),
    ]);
  });

  it('keeps the row pending with the error when ghost stays down through every retry', async () => {
    sealDown(() => new Response('{}', { status: 500 }));
    const res = await buy();
    expect(res.status).toBe(503);
    expect(refunds()).toHaveLength(3);
    const rows = await pending();
    expect(rows).toEqual([
      expect.objectContaining({ payment_tx: PAYMENT, payer: '0.0.123456', status: 'pending', attempts: 1 }),
    ]);
    expect(rows[0]?.last_error).toContain('500');
  });

  it('records the fortune ID and payment with the refund reason ghost is asked for', async () => {
    sealDown(() => new Response('{}', { status: 500 }));
    await buy();
    const [row] = await pending();
    expect(row?.ref).toBe(ghostCalls.find((c) => c.path === '/fortunes')?.body.id);
    expect(refunds()[0]?.body).toMatchObject({ roundId: row?.ref, account: '0.0.123456', amountTinybar: '100000000' });
  });

  it('records a row with no payer and makes no ghost refund call', async () => {
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 500 }) : Response.json({ tx: '0.0.G@1' }));
    const noPayer: RequestHandler = (_req, res, next) => {
      res.locals.payment = { id: PAYMENT, payer: null, amountTinybar: '100000000', mode: 'x402' };
      next();
    };
    const res = await request(appWith(noPayer)).post('/api/fortunes').send({});
    expect(res.status).toBe(503);
    expect(refunds()).toEqual([]);
    expect(await pending()).toEqual([expect.objectContaining({ payment_tx: PAYMENT, payer: null, status: 'pending' })]);
  });

  it('does not record a second refund for a replayed paid request, and reuses the first one', async () => {
    sealDown(() => new Response('{}', { status: 500 }));
    await buy();
    const firstRef = (await pending())[0]?.ref;
    ghost = (call) =>
      call.path === '/fortunes' ? new Response('{}', { status: 423 }) : Response.json({ tx: '0.0.G@1' });
    await buy();
    expect(await pending()).toHaveLength(1);
    expect(refunds().at(-1)?.body.roundId).toBe(firstRef);
    expect((await pending())[0]?.status).toBe('done');
  });

  it('makes no ghost call for a payment whose refund is already done', async () => {
    ghost = (call) => (call.path === '/fortunes' ? new Response('{}', { status: 423 }) : Response.json({ tx: '0.0.G@1' }));
    await buy();
    expect(refunds()).toHaveLength(1);
    await buy();
    expect(refunds()).toHaveLength(1);
  });
});
