import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { encodeMessage } from '@ghost/protocol/messages';
import type { RevealMessage } from '@ghost/protocol/types';
import { insertPick, setPickHcsSeq } from '@ghost/store/picks';
import { upsertRound } from '@ghost/store/rounds';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';
import { hcsRef } from './ref.js';
import { roundState } from './routes/rounds.js';

const ID = 'r-2026-12-05T10:05Z' as const;
const OPEN = new Date('2026-12-05T10:05:00Z');
const CLOSE = new Date('2026-12-05T10:10:00Z');
const HEX = 'a'.repeat(64);
const PLAN = { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 } as const;

let db: TestDb;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.pool.query('truncate rounds, picks');
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-05T10:07:30Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

function mirror(status: number, body: unknown = {}): typeof fetch {
  return (async () => new Response(JSON.stringify(body), { status })) as typeof fetch;
}

function revealFetch(message: RevealMessage, sequence = 77): typeof fetch {
  const raw = {
    sequence_number: sequence,
    consensus_timestamp: '1764929110.123456789',
    message: Buffer.from(encodeMessage(message)).toString('base64'),
  };
  return (async () => new Response(JSON.stringify(raw), { status: 200 })) as typeof fetch;
}

const reveal: RevealMessage = { v: 1, type: 'reveal', id: ID, plan: PLAN, salt: HEX, swapTx: null, swapError: null };

async function app(fetchImpl: typeof fetch = mirror(500)) {
  const ctx: Ctx = { config: loadConfig({}), pool: () => db.pool, fetch: fetchImpl };
  return createApp(ctx);
}

describe('hcsRef', () => {
  it('builds the HashScan URL for a topic and sequence', () => {
    expect(hcsRef('0.0.5', 7, '1764929110.123456789').url).toBe('https://hashscan.io/testnet/topic/0.0.5?s=7');
  });

  it('uses the network it is given', () => {
    expect(hcsRef('0.0.5', 7, '1764929110.123456789', 'mainnet').url).toBe('https://hashscan.io/mainnet/topic/0.0.5?s=7');
  });

  it.each(['5', '0.5', '0.0.5.6', '0.0.N', 'https://x/0.0.5'])('rejects topic %s', (topic) => {
    expect(() => hcsRef(topic, 7, '1764929110.123456789')).toThrow(TypeError);
  });
});

describe('roundState', () => {
  const row = { opens_at: OPEN, closes_at: CLOSE, void_reason: null, reveal_seq: null };
  const at = (ms: number) => new Date(OPEN.getTime() + ms);

  it('covers every state at the boundaries', () => {
    expect(roundState(row, at(-1))).toBe('sealed');
    expect(roundState(row, at(0))).toBe('entry');
    expect(roundState(row, at(60_000))).toBe('racing');
    expect(roundState(row, at(300_000))).toBe('closed');
    expect(roundState({ ...row, reveal_seq: '77' }, at(400_000))).toBe('revealed');
    expect(roundState({ ...row, void_reason: 'quote_unavailable' }, at(1))).toBe('void');
  });

  it('gives void over revealed when both are set', () => {
    expect(roundState({ ...row, reveal_seq: '77', void_reason: 'missing_reveal' }, at(400_000))).toBe('void');
  });
});

describe('GET /api/rounds/current', () => {
  it('returns an aligned ID and null commit when the table is empty', async () => {
    const res = await request(await app()).get('/api/rounds/current');
    expect(res.status).toBe(200);
    expect(res.body.id).toMatch(/^r-\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z$/);
    expect(res.body.id).toBe(ID);
    expect(res.body.state).toBe('sealed');
    expect(res.body.commit).toBeNull();
    expect(res.body.serverTime).toBe('2026-12-05T10:07:30Z');
  });

  it('returns the round whose window contains now, with its commit ref', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, commit_seq: '7', commit_ts: '1764929110.000000001' });
    const res = await request(await app()).get('/api/rounds/current');
    expect(res.body).toMatchObject({
      id: ID,
      state: 'racing',
      opensAt: '2026-12-05T10:05:00Z',
      entryClosesAt: '2026-12-05T10:06:00Z',
      closesAt: '2026-12-05T10:10:00Z',
      entryFeeTinybar: '50000000',
    });
    expect(res.body.commit.url).toBe('https://hashscan.io/testnet/topic/0.0.1001?s=7');
  });

  it('returns the next scheduled round when none is open', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE });
    vi.setSystemTime(new Date('2026-12-05T10:01:00Z'));
    const res = await request(await app()).get('/api/rounds/current');
    expect(res.body).toMatchObject({ id: ID, state: 'sealed', commit: null });
  });
});

describe('GET /api/rounds/:id', () => {
  it('returns 404 ROUND_NOT_FOUND for an unknown ID', async () => {
    const res = await request(await app()).get('/api/rounds/r-1999-01-01T00:00Z');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUND_NOT_FOUND');
    expect(res.body.error.hint).not.toBe('');
  });

  it.each(['r-xyz', 'r-2026-12-05T10:07Z', 'f-1a2b3c4d'])('returns 404 for malformed ID %s', async (id) => {
    const res = await request(await app()).get(`/api/rounds/${id}`);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUND_NOT_FOUND');
  });

  it('omits plan and salt before the reveal exists, even if the row holds a plan', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, plan: PLAN });
    const res = await request(await app()).get(`/api/rounds/${ID}`);
    expect(res.status).toBe(200);
    expect(res.body.reveal).toBeNull();
    expect(JSON.stringify(res.body)).not.toContain('"plan"');
    expect(JSON.stringify(res.body)).not.toContain('"salt"');
  });

  it('returns plan and salt from the reveal message on HCS', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, reveal_seq: '77' });
    const res = await request(await app(revealFetch(reveal))).get(`/api/rounds/${ID}`);
    expect(res.status).toBe(200);
    expect(res.body.reveal.plan).toEqual(PLAN);
    expect(res.body.reveal.salt).toBe(HEX);
    expect(res.body.reveal.ref).toMatchObject({ topicId: '0.0.1001', sequence: 77 });
    expect(res.body.state).toBe('revealed');
  });

  it('rejects a reveal message whose ID does not match the round', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, reveal_seq: '77' });
    const other = { ...reveal, id: 'r-2026-12-05T10:10Z' } as RevealMessage;
    const res = await request(await app(revealFetch(other))).get(`/api/rounds/${ID}`);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(JSON.stringify(res.body)).not.toContain(HEX);
  });

  it('returns 503 UPSTREAM_UNAVAILABLE when the Mirror Node fails', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, reveal_seq: '77' });
    const res = await request(await app(mirror(500))).get(`/api/rounds/${ID}`);
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(res.body.error.hint).not.toBe('');
  }, 10_000);

  it('gives integer moveBps and a brier with at most 4 decimals for a scored round', async () => {
    await upsertRound(db.pool, {
      id: ID,
      opens_at: OPEN,
      closes_at: CLOSE,
      move_bps: -12,
      ghost_dir: 'DOWN',
      brier: '0.14443',
      result: 'ok',
      result_seq: '99',
      result_ts: '1764929400.000000001',
    });
    const res = await request(await app()).get(`/api/rounds/${ID}`);
    expect(res.body.result).toMatchObject({
      status: 'ok',
      moveBps: -12,
      flat: false,
      ghostDir: 'DOWN',
      ghostCorrect: true,
      brier: 0.1444,
    });
    expect(Number.isInteger(res.body.result.moveBps)).toBe(true);
    expect(res.body.result.ref.sequence).toBe(99);
  });

  it('marks a flat move as flat and a wrong direction as not correct', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, move_bps: 2, ghost_dir: 'UP', brier: '0.3', result: 'ok', result_seq: '99', result_ts: '1764929400.000000001' });
    const res = await request(await app()).get(`/api/rounds/${ID}`);
    expect(res.body.result).toMatchObject({ flat: true, ghostCorrect: false });
  });

  it('returns a void result with its reason', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, void_reason: 'quote_unavailable', result: 'void' });
    const res = await request(await app()).get(`/api/rounds/${ID}`);
    expect(res.body.state).toBe('void');
    expect(res.body.result).toEqual({ status: 'void', reason: 'quote_unavailable' });
  });

  it('returns a void result for a void reason set before scoring', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE, void_reason: 'quote_unavailable' });
    const res = await request(await app()).get(`/api/rounds/${ID}`);
    expect(res.body.result).toEqual({ status: 'void', reason: 'quote_unavailable' });
  });

  it('returns null result before scoring', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE });
    const res = await request(await app()).get(`/api/rounds/${ID}`);
    expect(res.body.result).toBeNull();
    expect(res.body.swap).toEqual({ tx: null, error: null });
  });

  it('lists picks with HCS refs only once the pick is logged', async () => {
    await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: CLOSE });
    const payment = '0.0.123456@1764929110.000000000';
    await insertPick(db.pool, { round_id: ID, player_account: '0.0.123456', choice: 'UP', payment_tx: payment, paid_at: null });
    const before = await request(await app()).get(`/api/rounds/${ID}`);
    expect(before.body.picks).toEqual([
      { player: '0.0.123456', choice: 'UP', paymentTx: payment, outcome: null, refundTx: null, ref: null },
    ]);
    await setPickHcsSeq(db.pool, (await db.pool.query('select id from picks')).rows[0].id, '55', null, '1764929111.000000001');
    const after = await request(await app()).get(`/api/rounds/${ID}`);
    expect(after.body.picks[0].ref).toMatchObject({ topicId: '0.0.1002', sequence: 55, url: 'https://hashscan.io/testnet/topic/0.0.1002?s=55' });
    expect(after.body.picks[0].paymentTx).toBe(payment);
  });
});
