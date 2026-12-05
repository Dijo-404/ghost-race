import express from 'express';
import request from 'supertest';
import { PrivateKey } from '@hashgraph/sdk';
import { payerSigner } from '@ghost/pay';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';
import { errorHandler, ApiError } from './errors.js';
import { paywall } from './paywall.js';
import { NETWORK, parseX402Enabled, paymentRequirements, settle } from './x402.js';

const config = loadConfig({});
const ID_RE = /^free-[0-9a-f-]{36}$/;
const FEE = '0.0.7162784';
const PAYER = '0.0.123456';
// The payer's signed transfer for the entry requirements, as a client sends it in PAYMENT-SIGNATURE.
// Each test signs its own, because the replay set is module-wide and keyed on the signed transaction.
const signPay = () =>
  payerSigner({ payer: PAYER, key: PrivateKey.generateECDSA().toStringDer() })({
    ...paymentRequirements('entry', config, FEE),
    x402Version: 2,
    resource: { url: 'http://api.test/api/route' },
  });
let PAY = '';
beforeEach(async () => {
  PAY = await signPay();
});
const SUPPORTED = { kinds: [{ x402Version: 2, scheme: 'exact', network: NETWORK, extra: { feePayer: FEE } }] };
const TX = (n: number) => `0.0.5@1764929110.${String(n).padStart(9, '0')}`;

let txSeq = 0;
const nextTx = () => TX(++txSeq);

// Answers GET /supported, and every other facilitator URL with reply.
function facilitator(reply: (url: string) => Response) {
  return vi.fn(async (input: URL | string) =>
    String(input).endsWith('/supported') ? Response.json(SUPPORTED) : reply(String(input)),
  );
}

const settleCalls = (fetchFn: ReturnType<typeof vi.fn>) =>
  fetchFn.mock.calls.filter(([url]) => String(url).endsWith('/settle')) as unknown as [URL, RequestInit][];

function appWith(kind: 'entry' | 'fortune', fetchFn: typeof fetch) {
  const ctx: Ctx = {
    config,
    pool: () => {
      throw new Error('no database in unit tests');
    },
    fetch: fetchFn,
  };
  const app = express();
  app.use(express.json());
  app.locals.ctx = ctx;
  app.post('/api/route', paywall(kind), (_req, res) => {
    res.json({ payment: res.locals.payment });
  });
  app.use(errorHandler);
  return app;
}

const settledReply = (tx: string) => () =>
  Response.json({
    success: true,
    transaction: tx,
    network: NETWORK,
    payer: '0.0.123456',
  });

afterEach(() => {
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('parseX402Enabled', () => {
  it('accepts true and false', () => {
    expect(parseX402Enabled({ X402_ENABLED: 'true' })).toBe(true);
    expect(parseX402Enabled({ X402_ENABLED: 'false' })).toBe(false);
  });

  it('returns false when unset outside production', () => {
    expect(parseX402Enabled({})).toBe(false);
    expect(parseX402Enabled({ NODE_ENV: 'test' })).toBe(false);
  });

  it('throws naming X402_ENABLED when unset in production', () => {
    expect(() => parseX402Enabled({ NODE_ENV: 'production' })).toThrow(/X402_ENABLED/);
  });

  it.each(['maybe', 'TRUE'])('throws naming X402_ENABLED for %s', (value) => {
    expect(() => parseX402Enabled({ X402_ENABLED: value })).toThrow(/X402_ENABLED/);
  });
});

describe('paywall free mode', () => {
  it('lets the request through with a free id and no payment', async () => {
    vi.stubEnv('X402_ENABLED', 'false');
    const app = appWith('entry', vi.fn() as unknown as typeof fetch);
    const first = await request(app).post('/api/route').send({ player: '0.0.123456' });
    const second = await request(app).post('/api/route').send({});
    expect(first.status).toBe(200);
    expect(first.body.payment).toEqual({
      id: expect.stringMatching(ID_RE),
      payer: '0.0.123456',
      amountTinybar: '0',
      mode: 'free',
    });
    expect(second.body.payment.id).toMatch(ID_RE);
    expect(second.body.payment.id).not.toBe(first.body.payment.id);
    expect(second.body.payment.payer).toBeNull();
  });
});

describe('paywall x402 mode', () => {
  it('answers 402 with the v2 accepts entry when no PAYMENT-SIGNATURE header is sent', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const fetchFn = facilitator(() => new Response('unused', { status: 500 }));
    const app = appWith('entry', fetchFn as unknown as typeof fetch);
    const res = await request(app).post('/api/route');
    expect(res.status).toBe(402);
    expect(res.body.x402Version).toBe(2);
    expect(res.body.error).toBe('payment required');
    expect(res.body.resource.url).toMatch(/\/api\/route$/);
    expect(res.body.accepts[0]).toEqual({
      scheme: 'exact',
      network: 'hedera:testnet',
      asset: '0.0.0',
      payTo: config.GHOST_ACCOUNT_ID,
      amount: config.ENTRY_FEE_TINYBAR,
      maxTimeoutSeconds: 60,
      extra: { feePayer: FEE },
    });
    expect(JSON.parse(Buffer.from(String(res.headers['payment-required']), 'base64').toString())).toEqual(res.body);
    expect(settleCalls(fetchFn)).toHaveLength(0);
  });

  it('answers 503 and quotes nothing when the facilitator has no hedera:testnet fee payer', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const fetchFn = vi.fn(async () => Response.json({ kinds: [{ scheme: 'exact', network: 'eip155:80002' }] }));
    const app = appWith('entry', fetchFn as unknown as typeof fetch);
    const res = await request(app).post('/api/route');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(res.body.accepts).toBeUndefined();
  });

  it('quotes the fortune fee for the fortune kind', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const app = appWith('fortune', facilitator(() => new Response('unused', { status: 500 })) as unknown as typeof fetch);
    const res = await request(app).post('/api/route');
    expect(res.body.accepts[0].amount).toBe(config.FORTUNE_FEE_TINYBAR);
  });

  it('passes the payment when the facilitator settles it and sets PAYMENT-RESPONSE', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const tx = nextTx();
    const fetchFn = facilitator(settledReply(tx));
    const app = appWith('entry', fetchFn as unknown as typeof fetch);
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(200);
    expect(res.body.payment).toEqual({
      id: tx,
      payer: '0.0.123456',
      amountTinybar: config.ENTRY_FEE_TINYBAR,
      mode: 'x402',
    });
    const receipt = JSON.parse(Buffer.from(String(res.headers['payment-response']), 'base64').toString());
    expect(receipt).toMatchObject({
      success: true,
      transaction: tx,
      network: 'hedera:testnet',
      payer: '0.0.123456',
    });
    const [url, init] = settleCalls(fetchFn)[0] as [URL, RequestInit];
    expect(String(url)).toBe('http://localhost:4000/settle');
    const body = JSON.parse(String(init.body));
    expect(body).toEqual({
      x402Version: 2,
      paymentPayload: JSON.parse(Buffer.from(PAY, 'base64').toString()),
      paymentRequirements: expect.objectContaining({ amount: config.ENTRY_FEE_TINYBAR, asset: '0.0.0', extra: { feePayer: FEE } }),
    });
  });

  it('rejects a replayed payment with 409 and does not pass it on', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const tx = nextTx();
    const fetchFn = facilitator(settledReply(tx));
    const app = appWith('entry', fetchFn as unknown as typeof fetch);
    expect((await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY)).status).toBe(200);
    const again = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(again.status).toBe(409);
    expect(again.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(again.body.payment).toBeUndefined();
    expect(settleCalls(fetchFn)).toHaveLength(1);
  });

  it('lets a payment be retried after the facilitator refuses it', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const fetchFn = facilitator(() => Response.json({ success: false }, { status: 400 }));
    const app = appWith('entry', fetchFn as unknown as typeof fetch);
    expect((await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY)).status).toBe(402);
    expect((await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY)).status).toBe(402);
    expect(settleCalls(fetchFn)).toHaveLength(2);
  });

  it('answers 402 PAYMENT_NOT_SETTLED when the facilitator rejects the payment', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const app = appWith(
      'entry',
      facilitator(() =>
        Response.json({ success: false, errorReason: 'insufficient_funds' }, { status: 400 }),
      ) as unknown as typeof fetch,
    );
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_NOT_SETTLED');
    expect(res.body.payment).toBeUndefined();
  });

  it.each([
    ['success:false with a transaction', { success: false, transaction: TX(900) }],
    ['success missing', { transaction: TX(901) }],
    ['success as the string "false"', { success: 'false', transaction: TX(902) }],
  ])('answers 402 PAYMENT_NOT_SETTLED for a 200 reply with %s', async (_label, reply) => {
    vi.stubEnv('X402_ENABLED', 'true');
    const app = appWith(
      'entry',
      facilitator(() => Response.json(reply)) as unknown as typeof fetch,
    );
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_NOT_SETTLED');
    expect(res.body.payment).toBeUndefined();
  });

  it('keeps a path prefix in FACILITATOR_URL when settling', async () => {
    const tx = nextTx();
    const fetchFn = facilitator(settledReply(tx));
    const reqs = paymentRequirements('entry', config, FEE);
    for (const base of ['https://fac.test/v1/x402', 'https://fac.test/v1/x402/']) {
      await settle(fetchFn as unknown as typeof fetch, base, PAY, reqs);
    }
    const urls = fetchFn.mock.calls.map(([url]) => String(url));
    expect(urls.filter((u) => u.endsWith('/settle'))).toEqual([
      'https://fac.test/v1/x402/settle',
      'https://fac.test/v1/x402/settle',
    ]);
    expect(urls.filter((u) => u.endsWith('/supported'))).toEqual([]);
  });

  it('answers 503 UPSTREAM_UNAVAILABLE on a facilitator 5xx', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const app = appWith('entry', facilitator(() => new Response('oops', { status: 502 })) as unknown as typeof fetch);
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('answers 503 when the facilitator fetch throws', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const app = appWith('entry', (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch);
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('answers 500 with a do-not-retry hint when a settled reply has no valid transaction id', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const app = appWith(
      'entry',
      facilitator(() => Response.json({ success: true, transaction: '0.0.5-1764929110-1' })) as unknown as typeof fetch,
    );
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.hint).toContain('Do not retry');
    expect(res.body.payment).toBeUndefined();
  });

  it('attributes the payment to the signed debit account when the facilitator names the fee payer', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const tx = nextTx();
    const app = appWith(
      'entry',
      facilitator(() => Response.json({ success: true, transactionId: tx, network: NETWORK, payer: FEE })) as unknown as typeof fetch,
    );
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', PAY);
    expect(res.status).toBe(200);
    expect(res.body.payment).toEqual({ id: tx, payer: PAYER, amountTinybar: config.ENTRY_FEE_TINYBAR, mode: 'x402' });
  });

  it('answers 402 and never reaches settle for a payment that pays another account', async () => {
    vi.stubEnv('X402_ENABLED', 'true');
    const fetchFn = facilitator(settledReply(nextTx()));
    const otherPayee = await payerSigner({ payer: PAYER, key: PrivateKey.generateECDSA().toStringDer() })({
      ...paymentRequirements('entry', config, FEE),
      payTo: '0.0.777',
      x402Version: 2,
      resource: { url: 'http://api.test/api/route' },
    });
    const app = appWith('entry', fetchFn as unknown as typeof fetch);
    const res = await request(app).post('/api/route').set('PAYMENT-SIGNATURE', otherPayee);
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_NOT_SETTLED');
    expect(res.body.payment).toBeUndefined();
    expect(settleCalls(fetchFn)).toHaveLength(0);
  });

  it('gives up after 5 s when the facilitator is silent', async () => {
    vi.useFakeTimers();
    const silent = (() => new Promise<Response>(() => {})) as unknown as typeof fetch;
    const reqs = paymentRequirements('entry', config, FEE);
    let outcome: unknown;
    const pending = settle(silent, 'http://facilitator.test', PAY, reqs).catch((e: unknown) => {
      outcome = e;
    });
    await vi.advanceTimersByTimeAsync(4999);
    expect(outcome).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await pending;
    expect(outcome).toBeInstanceOf(ApiError);
    expect(outcome).toMatchObject({
      status: 503,
      code: 'UPSTREAM_UNAVAILABLE',
    });
  });
});
