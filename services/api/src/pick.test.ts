import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { setKv } from '@ghost/store/kv';
import { upsertRound } from '@ghost/store/rounds';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';
import { errorHandler } from './errors.js';
import { pickRouter } from './routes/pick.js';

const ID = 'r-2026-12-05T10:05Z';
const OPEN = new Date('2026-12-05T10:05:00Z');
const PAYMENT = '0.0.1@1764929110.000000000';
const PAYMENT2 = '0.0.1@1764929111.000000000';
const NEXT = 'r-2026-12-05T10:10Z';

let db: TestDb;
let now: Date;
let calls: number;
let paywall: RequestHandler;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.pool.query('truncate rounds, picks, kv');
  await upsertRound(db.pool, { id: ID, opens_at: OPEN, closes_at: new Date(OPEN.getTime() + 300_000) });
  await upsertRound(db.pool, { id: NEXT, opens_at: new Date(OPEN.getTime() + 300_000), closes_at: new Date(OPEN.getTime() + 600_000) });
  now = new Date(OPEN.getTime() + 10_000);
  calls = 0;
  paywall = (_req, res, next) => {
    calls += 1;
    res.locals.payment = { id: PAYMENT, payer: '0.0.123456', amountTinybar: '50000000', mode: 'x402' };
    next();
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

function appWith(pay: RequestHandler = paywall) {
  const ctx: Ctx = { config: loadConfig({}), pool: () => db.pool, fetch: (() => Promise.reject(new Error('no network'))) as typeof fetch };
  const app = express();
  app.use(express.json());
  app.locals.ctx = ctx;
  app.use('/api', pickRouter(pay, { clock: () => now }));
  app.use(errorHandler);
  return app;
}

const post = (round: string, body: Record<string, unknown>) => request(appWith()).post(`/api/rounds/${round}/pick`).send(body);

function payingAs(account: string, tx: string): RequestHandler {
  return (_req, res, next) => {
    res.locals.payment = { id: tx, payer: account, amountTinybar: '50000000', mode: 'x402' };
    next();
  };
}

// Stands in for a racing request whose pick was saved between this request's pre-payment check and its settlement.
function racingPick(tx: string, beforeSettle: () => void = () => {}): RequestHandler {
  return async (req, res, next) => {
    await db.pool.query('insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1, $2, $3, $4, $5)', [
      ID,
      '0.0.123456',
      'DOWN',
      tx,
      now.toISOString(),
    ]);
    beforeSettle();
    paywall(req, res, next);
  };
}

async function rows() {
  const { rows } = await db.pool.query<{ payment_tx: string; hcs_seq: string | null; outcome: string | null }>(
    'select payment_tx, hcs_seq, outcome from picks order by id',
  );
  return rows;
}

describe('POST /rounds/:id/pick', () => {
  it('rejects a choice other than UP or DOWN before the paywall', async () => {
    const res = await post(ID, { choice: 'left', player: '0.0.123456' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_CHOICE');
    expect(calls).toBe(0);
  });

  it('rejects a malformed player before the paywall', async () => {
    const res = await post(ID, { choice: 'UP', player: 'alice' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_PLAYER');
    expect(calls).toBe(0);
  });

  it('returns 404 for an unknown round before the paywall', async () => {
    const res = await post('r-2026-12-05T11:00Z', { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUND_NOT_FOUND');
    expect(calls).toBe(0);
  });

  it('closes 61 s after opening without taking payment', async () => {
    now = new Date(OPEN.getTime() + 61_000);
    const res = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.message).toBe('The entry window closed 1 s ago.');
    expect(calls).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it('refuses before the round opens without taking payment', async () => {
    now = new Date(OPEN.getTime() - 5_000);
    const res = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.message).toBe('The entry window opens in 5 s.');
    expect(calls).toBe(0);
  });

  it('saves a late payment as one row for settlement and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const late: RequestHandler = (req, res, next) => {
      now = new Date(OPEN.getTime() + 62_000);
      paywall(req, res, next);
    };
    const res = await request(appWith(late)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.hint).toBe('Payment received after the window closed. A refund is requested.');
    expect(await rows()).toEqual([{ payment_tx: PAYMENT, hcs_seq: null, outcome: null }]);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'late_payment', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }),
    );
  });

  it('returns 409 PAYMENT_REPLAYED for a late payment already used', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await post(ID, { choice: 'UP', player: '0.0.123456' });
    const late: RequestHandler = (req, res, next) => {
      now = new Date(OPEN.getTime() + 62_000);
      paywall(req, res, next);
    };
    const res = await request(appWith(late)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.555555' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(await rows()).toHaveLength(1);
  });

  it('saves a pending pick inside the window', async () => {
    const res = await post(ID, { choice: 'DOWN', player: '0.0.123456' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pick: { id: ID, player: '0.0.123456', choice: 'DOWN', paymentTx: PAYMENT } });
    expect(await rows()).toEqual([{ payment_tx: PAYMENT, hcs_seq: null, outcome: null }]);
  });

  it('records the paying account, not a body player that differs from it', async () => {
    const other: RequestHandler = (req, res, next) => {
      res.locals.payment = { id: PAYMENT, payer: '0.0.999999', amountTinybar: '50000000', mode: 'x402' };
      next();
    };
    const res = await request(appWith(other)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(200);
    expect(res.body.pick.player).toBe('0.0.999999');
    const { rows: stored } = await db.pool.query<{ player_account: string }>('select player_account from picks');
    expect(stored).toEqual([{ player_account: '0.0.999999' }]);
  });

  it('returns 409 PAYMENT_REPLAYED when the same payment is sent for another round', async () => {
    const first = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(first.status).toBe(200);
    now = new Date(OPEN.getTime() + 310_000);
    const second = await request(appWith()).post(`/api/rounds/${NEXT}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(await rows()).toHaveLength(1);
  });

  it('refuses a second pick by the same player before the paywall, and takes no payment', async () => {
    expect((await post(ID, { choice: 'UP', player: '0.0.123456' })).status).toBe(200);
    const second = await post(ID, { choice: 'DOWN', player: '0.0.123456' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('ALREADY_PICKED');
    expect(second.body.error.message).toBe('You already picked in this round.');
    expect(second.body.error.hint).toBe('No payment was taken. Wait for the next round.');
    expect(calls).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it('refuses a second free pick by the same player before the paywall', async () => {
    const free: RequestHandler = (_req, res, next) => {
      res.locals.payment = { id: 'free-1', payer: '0.0.999999', amountTinybar: '0', mode: 'free' };
      next();
    };
    expect((await request(appWith(free)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' })).status).toBe(200);
    const second = await request(appWith(free)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('ALREADY_PICKED');
    expect(await rows()).toHaveLength(1);
  });

  it('does not block a different player in the same round', async () => {
    expect((await post(ID, { choice: 'UP', player: '0.0.123456' })).status).toBe(200);
    const res = await request(appWith(payingAs('0.0.777777', PAYMENT2))).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.777777' });
    expect(res.status).toBe(200);
    expect(await rows()).toHaveLength(2);
  });

  it('does not block the same player in another round', async () => {
    expect((await post(ID, { choice: 'UP', player: '0.0.123456' })).status).toBe(200);
    now = new Date(OPEN.getTime() + 310_000);
    const res = await request(appWith(payingAs('0.0.123456', PAYMENT2))).post(`/api/rounds/${NEXT}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(200);
    expect(await rows()).toHaveLength(2);
  });

  it('records no second paid pick when a racing request already picked, and asks for a refund', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWith(racingPick(PAYMENT2))).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PICKED');
    expect(res.body.error.message).toBe('You already picked in this round.');
    expect(res.body.error.hint).toMatch(/The payment settled, so a refund is requested/);
    expect((await rows()).map((r) => r.payment_tx)).toEqual([PAYMENT2]);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'paid_duplicate', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456', recorded: false }),
    );
  });

  it('records a late paid duplicate as the late path does, and logs it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWith(racingPick(PAYMENT2, () => (now = new Date(OPEN.getTime() + 62_000)))))
      .post(`/api/rounds/${ID}/pick`)
      .send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.hint).toBe('Payment received after the window closed. A refund is requested.');
    expect((await rows()).map((r) => r.payment_tx)).toEqual([PAYMENT2, PAYMENT]);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'paid_duplicate', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456', recorded: true }),
    );
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'late_payment', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }),
    );
  });

  it('refuses a round voided by the indexer before taking payment', async () => {
    await db.pool.query("update rounds set void_reason = 'ghost_paused' where id = $1", [ID]);
    const res = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.message).toBe('The round is void, so it takes no entries.');
    expect(calls).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it('refuses a round settlement has marked refund-needed before taking payment', async () => {
    await setKv(db.pool, `refund-needed:${ID}`, 'void_round');
    const res = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(calls).toBe(0);
    expect(await rows()).toEqual([]);
  });

  it.each([null, '0xabc'])('never records a body player when a settled x402 payment has payer %s', async (payer) => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unattributed: RequestHandler = (_req, res, next) => {
      res.locals.payment = { id: PAYMENT, payer, amountTinybar: '50000000', mode: 'x402' };
      next();
    };
    const res = await request(appWith(unattributed)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.hint).toMatch(/Do not retry/);
    expect(await rows()).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'paid_unattributed', round_id: ID, payment_tx: PAYMENT, payer }),
    );
    const { rows: marker } = await db.pool.query<{ value: unknown }>('select value from kv where key = $1', [`paid-unattributed:${PAYMENT}`]);
    expect(marker).toEqual([{ value: { round_id: ID, payer } }]);
  });

  it('logs and returns 500 without a retry hint when the pick insert fails for a reason other than a replay', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = db.pool.query.bind(db.pool);
    vi.spyOn(db.pool, 'query').mockImplementation(((sql: string, params?: unknown[]) =>
      sql.includes('insert into picks') ? Promise.reject(new Error('connection terminated')) : real(sql, params)) as never);
    const res = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.hint).toMatch(/Do not retry/);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'paid_unrecorded', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }),
    );
    expect(await rows()).toEqual([]);
  });

  it('keeps the body player in free mode', async () => {
    const free: RequestHandler = (_req, res, next) => {
      res.locals.payment = { id: 'free-1', payer: '0.0.999999', amountTinybar: '0', mode: 'free' };
      next();
    };
    const res = await request(appWith(free)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(200);
    expect(res.body.pick.player).toBe('0.0.123456');
  });
});
