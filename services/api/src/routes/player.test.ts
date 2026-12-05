import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { insertPick, setPickHcsSeq, setPickOutcome } from '@ghost/store/picks';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Ctx } from '../ctx.js';

const PLAYER = '0.0.5';
const FEE = '50000000';

let db: TestDb;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.pool.query('truncate picks, kv, ledger');
});

async function app() {
  const ctx: Ctx = { config: loadConfig({}), pool: () => db.pool, fetch: (async () => new Response('{}')) as typeof fetch };
  return createApp(ctx);
}

const add = (round: string, account: string, payment: string) =>
  insertPick(db.pool, { round_id: round, player_account: account, choice: 'UP', payment_tx: payment, paid_at: null });

describe('GET /api/players/:account', () => {
  it('rejects a malformed account with the error shape', async () => {
    const server = await app();
    for (const bad of ['0.0.abc', '0.0.12345678901', '0.1.5', 'alice', '0.0.']) {
      const res = await request(server).get(`/api/players/${bad}`);
      expect(res.status, bad).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'INVALID_PLAYER' });
      expect(res.body.error.hint).toBeTruthy();
    }
  });

  it('returns an empty list and zero totals for an unknown account', async () => {
    const server = await app();
    const res = await request(server).get('/api/players/0.0.404');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      account: '0.0.404',
      picks: [],
      totals: { picks: 0, wins: 0, losses: 0, refundedTinybar: '0', paidTinybar: '0' },
    });
  });

  it('lists only this account, newest first, with outcome, refund and ref', async () => {
    const older = await add('r-2026-12-05T10:00Z', PLAYER, '0.0.5@1.000000001');
    const newer = await add('r-2026-12-05T10:05Z', PLAYER, '0.0.5@2.000000001');
    await add('r-2026-12-05T10:05Z', '0.0.9', '0.0.9@3.000000001');
    await setPickOutcome(db.pool, older.id, 'player_beats_ghost', '0.0.G@10');
    await setPickHcsSeq(db.pool, newer.id, '55', null, '1764929110.000000000');

    const res = await request(await app()).get(`/api/players/${PLAYER}`);
    expect(res.status).toBe(200);
    expect(res.body.picks).toEqual([
      {
        roundId: 'r-2026-12-05T10:05Z',
        choice: 'UP',
        outcome: null,
        paymentTx: '0.0.5@2.000000001',
        refundTx: null,
        paidAt: null,
        ref: {
          topicId: '0.0.1002',
          sequence: 55,
          consensusTimestamp: '1764929110.000000000',
          url: 'https://hashscan.io/testnet/topic/0.0.1002?s=55',
        },
      },
      {
        roundId: 'r-2026-12-05T10:00Z',
        choice: 'UP',
        outcome: 'player_beats_ghost',
        paymentTx: '0.0.5@1.000000001',
        refundTx: '0.0.G@10',
        paidAt: null,
        ref: null,
      },
    ]);
    expect(res.body.totals).toEqual({ picks: 2, wins: 1, losses: 0, refundedTinybar: FEE, paidTinybar: '0' });
  });

  it('returns at most 100 picks while totals count them all', async () => {
    for (let i = 1; i <= 101; i++) await add(`r-${i}`, PLAYER, `0.0.5@${i}.000000001`);
    const res = await request(await app()).get(`/api/players/${PLAYER}`);
    expect(res.body.picks).toHaveLength(100);
    expect(res.body.picks[0].roundId).toBe('r-101');
    expect(res.body.totals.picks).toBe(101);
  });
});
