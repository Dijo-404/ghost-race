import http from 'node:http';
import express, { type RequestHandler } from 'express';
import request from 'supertest';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { PrivateKey } from '@hashgraph/sdk';
import { payerSigner } from '@ghost/pay';
import { setKv } from '@ghost/store/kv';
import { upsertRound } from '@ghost/store/rounds';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';
import { ApiError, errorHandler } from './errors.js';
import { pickRouter } from './routes/pick.js';
import { paymentRequirements } from './x402.js';

const ID = 'r-2026-12-05T10:05Z';
const OPEN = new Date('2026-12-05T10:05:00Z');
const PAYMENT = '0.0.1@1764929110.000000000';
const PAYMENT2 = '0.0.1@1764929111.000000000';
const FEE = '0.0.7162784';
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

function appWith(pay: RequestHandler = paywall, x402 = false) {
  const ctx: Ctx = { config: loadConfig({}), pool: () => db.pool, fetch: (() => Promise.reject(new Error('no network'))) as typeof fetch };
  const app = express();
  app.use(express.json());
  app.locals.ctx = ctx;
  app.use('/api', pickRouter(pay, { clock: () => now, x402 }));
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

const signedBy = (payer: string) =>
  payerSigner({ payer, key: PrivateKey.generateECDSA().toStringDer() })({
    ...paymentRequirements('entry', loadConfig({}), FEE),
    x402Version: 2,
    resource: { url: 'http://api.test/api/rounds/x/pick' },
  });

async function kvValue(key: string) {
  const { rows } = await db.pool.query<{ value: unknown }>('select value from kv where key = $1', [key]);
  return rows[0]?.value;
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
      payingAs('0.0.555555', PAYMENT)(req, res, next);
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

  it('records no second paid pick when a racing request already picked, and keeps the payment for an operator', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWith(racingPick(PAYMENT2))).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PICKED');
    expect(res.body.error.paid).toBe(true);
    expect(res.body.error.message).toBe('The payment settled, but you already picked in this round.');
    expect(res.body.error.hint).toMatch(/no refund is automatic.*paid-duplicate record/);
    expect((await rows()).map((r) => r.payment_tx)).toEqual([PAYMENT2]);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'paid_duplicate', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }));
    expect(await kvValue(`paid-duplicate:${PAYMENT}`)).toEqual({ round_id: ID, payer: '0.0.123456', amountTinybar: '50000000' });
  });

  it('answers a late paid duplicate as a duplicate and stores no pick for it', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWith(racingPick(PAYMENT2, () => (now = new Date(OPEN.getTime() + 62_000)))))
      .post(`/api/rounds/${ID}/pick`)
      .send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PICKED');
    expect(res.body.error.paid).toBe(true);
    expect((await rows()).map((r) => r.payment_tx)).toEqual([PAYMENT2]);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'paid_duplicate', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }));
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('late_payment'));
    expect(await kvValue(`paid-duplicate:${PAYMENT}`)).toEqual({ round_id: ID, payer: '0.0.123456', amountTinybar: '50000000' });
  });

  it('logs paid_unrecorded when the paid-duplicate record cannot be written', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = db.pool.query.bind(db.pool);
    vi.spyOn(db.pool, 'query').mockImplementation(((sql: string, params?: unknown[]) =>
      sql.startsWith('insert into kv') ? Promise.reject(new Error('disk full')) : real(sql, params)) as never);
    const res = await request(appWith(racingPick(PAYMENT2))).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.paid).toBeUndefined();
    expect(res.body.error.hint).toMatch(/Do not retry/);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'paid_unrecorded', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }));
  });

  it('logs paid_unrecorded and says do not retry when the post-settlement check fails after payment', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const real = db.pool.query.bind(db.pool);
    let picksChecks = 0;
    vi.spyOn(db.pool, 'query').mockImplementation(((sql: string, params?: unknown[]) => {
      if (sql.startsWith('select 1 from picks') && ++picksChecks === 2) return Promise.reject(new Error('connection reset'));
      return real(sql, params);
    }) as never);
    const res = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.paid).toBeUndefined();
    expect(res.body.error.hint).toMatch(/Do not retry/);
    expect(log).toHaveBeenCalledWith(JSON.stringify({ event: 'paid_unrecorded', round_id: ID, payment_tx: PAYMENT, payer: '0.0.123456' }));
    expect(await rows()).toEqual([]);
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

  it('returns 409 PAYMENT_REPLAYED, not a paid duplicate, when a settled replay is already recorded on a pick', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await request(appWith(racingPick(PAYMENT))).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(res.body.error.paid).toBeUndefined();
    expect((await rows()).map((r) => r.payment_tx)).toEqual([PAYMENT]);
    expect(await kvValue(`paid-duplicate:${PAYMENT}`)).toBeUndefined();
    expect(log).not.toHaveBeenCalledWith(expect.stringContaining('paid_duplicate'));
  });

  it('holds an aborted request slot until the facilitator calls have ended, then releases it', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let release!: () => void;
      const gate = new Promise<void>((r) => (release = r));
      let firstClosed = false;
      const slow: RequestHandler = async (req, res, next) => {
        calls += 1;
        if (calls === 1) {
          res.on('close', () => (firstClosed = true));
          await gate;
          next(new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'The payment facilitator did not answer in time.', 'Retry in a few seconds.'));
          return;
        }
        payingAs('0.0.123456', PAYMENT2)(req, res, next);
      };
      const server = appWith(slow).listen(0);
      const port = (server.address() as { port: number }).port;
      const body = JSON.stringify({ choice: 'UP', player: '0.0.123456' });
      const send = (): Promise<{ status: number; body: { error?: { code: string } } }> =>
        new Promise((resolve, reject) => {
          const req = http.request({ port, method: 'POST', path: `/api/rounds/${ID}/pick`, headers: { 'content-type': 'application/json' } }, (res) => {
            let data = '';
            res.on('data', (chunk) => (data += chunk));
            res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(data) }));
          });
          req.on('error', reject);
          req.end(body);
        });
      const first = http.request({ port, method: 'POST', path: `/api/rounds/${ID}/pick`, headers: { 'content-type': 'application/json', 'payment-signature': 'x' } });
      first.on('error', () => {});
      first.end(body);
      await vi.waitFor(() => expect(calls).toBe(1));
      first.destroy();
      await vi.waitFor(() => expect(firstClosed).toBe(true));

      const refused = await send();
      expect(refused.status).toBe(409);
      expect(refused.body.error?.code).toBe('PICK_IN_PROGRESS');
      expect(calls).toBe(1);

      vi.advanceTimersByTime(20_000);
      const admitted = await send();
      expect(admitted.status).toBe(200);
      expect((await rows()).map((r) => r.payment_tx)).toEqual([PAYMENT2]);

      release();
      server.closeAllConnections();
      server.close();
    } finally {
      vi.useRealTimers();
    }
  });

  it('frees the slot at once when a request with no payment aborts', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let firstClosed = false;
    const slow: RequestHandler = async (req, res, next) => {
      calls += 1;
      if (calls === 1) {
        res.on('close', () => (firstClosed = true));
        await gate;
        return;
      }
      payingAs('0.0.123456', PAYMENT2)(req, res, next);
    };
    const server = appWith(slow).listen(0);
    const port = (server.address() as { port: number }).port;
    const body = JSON.stringify({ choice: 'UP', player: '0.0.123456' });
    const first = http.request({ port, method: 'POST', path: `/api/rounds/${ID}/pick`, headers: { 'content-type': 'application/json' } });
    first.on('error', () => {});
    first.end(body);
    await vi.waitFor(() => expect(calls).toBe(1));
    first.destroy();
    await vi.waitFor(() => expect(firstClosed).toBe(true));

    const second = await new Promise<number>((resolve, reject) => {
      const req = http.request({ port, method: 'POST', path: `/api/rounds/${ID}/pick`, headers: { 'content-type': 'application/json' } }, (res) => {
        res.resume();
        res.on('end', () => resolve(res.statusCode ?? 0));
      });
      req.on('error', reject);
      req.end(body);
    });
    expect(second).toBe(200);

    release();
    server.closeAllConnections();
    server.close();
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

  it('refuses a second request for the same account while the first is in flight, before any payment', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: RequestHandler = async (req, res, next) => {
      calls += 1;
      await gate;
      payingAs('0.0.123456', PAYMENT)(req, res, next);
    };
    const first = request(appWith(slow)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' }).then((r) => r);
    await vi.waitFor(() => expect(calls).toBe(1));
    let secondPaid = 0;
    const counted: RequestHandler = (req, res, next) => {
      secondPaid += 1;
      payingAs('0.0.123456', PAYMENT2)(req, res, next);
    };
    const second = await request(appWith(counted)).post(`/api/rounds/${ID}/pick`).send({ choice: 'DOWN', player: '0.0.123456' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PICK_IN_PROGRESS');
    expect(second.body.error.message).toBe('A pick for this account is already being processed.');
    expect(second.body.error.hint).toBe('No payment was taken. Wait a few seconds, then check My picks before trying again.');
    expect(second.body.error.paid).toBeUndefined();
    expect(secondPaid).toBe(0);
    release();
    expect((await first).status).toBe(200);
    expect(await rows()).toEqual([{ payment_tx: PAYMENT, hcs_seq: null, outcome: null }]);
  });

  it('releases the in-flight key when the first request fails, so a retry can pay', async () => {
    const failing: RequestHandler = (_req, _res, next) => next(new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'The facilitator is down.', 'Retry.'));
    expect((await request(appWith(failing)).post(`/api/rounds/${ID}/pick`).send({ choice: 'UP', player: '0.0.123456' })).status).toBe(503);
    await new Promise((r) => setTimeout(r, 20));
    const retry = await post(ID, { choice: 'UP', player: '0.0.123456' });
    expect(retry.status).toBe(200);
  });

  it('x402: refuses before payment when the signed payer already picked, whatever the body player', async () => {
    await db.pool.query("insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1,'0.0.123456','UP',$2,$3)", [ID, PAYMENT, now.toISOString()]);
    const payer = await signedBy('0.0.123456');
    const res = await request(appWith(paywall, true)).post(`/api/rounds/${ID}/pick`).set('PAYMENT-SIGNATURE', payer).send({ choice: 'UP', player: '0.0.555555' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ALREADY_PICKED');
    expect(res.body.error.paid).toBeUndefined();
    expect(calls).toBe(0);
    expect(await rows()).toHaveLength(1);
  });

  it('x402: checks the payer, not the body player, so a picked body player does not block a new payer', async () => {
    await db.pool.query("insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1,'0.0.555555','UP',$2,$3)", [ID, PAYMENT2, now.toISOString()]);
    const payer = await signedBy('0.0.123456');
    const res = await request(appWith(paywall, true)).post(`/api/rounds/${ID}/pick`).set('PAYMENT-SIGNATURE', payer).send({ choice: 'UP', player: '0.0.555555' });
    expect(res.status).toBe(200);
    expect(res.body.pick.player).toBe('0.0.123456');
    expect(calls).toBe(1);
  });

  it('x402: a racing payer is refused before payment while the first request for that payer is in flight', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const slow: RequestHandler = async (req, res, next) => {
      calls += 1;
      await gate;
      payingAs('0.0.123456', PAYMENT)(req, res, next);
    };
    const payer = await signedBy('0.0.123456');
    const first = request(appWith(slow, true)).post(`/api/rounds/${ID}/pick`).set('PAYMENT-SIGNATURE', payer).send({ choice: 'UP', player: '0.0.123456' }).then((r) => r);
    await vi.waitFor(() => expect(calls).toBe(1));
    const second = await request(appWith(paywall, true)).post(`/api/rounds/${ID}/pick`).set('PAYMENT-SIGNATURE', payer).send({ choice: 'UP', player: '0.0.777777' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PICK_IN_PROGRESS');
    expect(calls).toBe(1);
    release();
    expect((await first).status).toBe(200);
  });

  it('free mode ignores a PAYMENT-SIGNATURE header and checks the body player', async () => {
    await db.pool.query("insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1,'0.0.123456','UP',$2,$3)", [ID, PAYMENT, now.toISOString()]);
    const payer = await signedBy('0.0.123456');
    const free: RequestHandler = (_req, res, next) => {
      res.locals.payment = { id: 'free-1', payer: '0.0.777777', amountTinybar: '0', mode: 'free' };
      next();
    };
    const res = await request(appWith(free)).post(`/api/rounds/${ID}/pick`).set('PAYMENT-SIGNATURE', payer).send({ choice: 'UP', player: '0.0.777777' });
    expect(res.status).toBe(200);
    expect(res.body.pick.player).toBe('0.0.777777');
  });
});
