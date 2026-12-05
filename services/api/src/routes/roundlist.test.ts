import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import request from 'supertest';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { upsertRound } from '@ghost/store/rounds';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Ctx } from '../ctx.js';

const ROUND_MS = 5 * 60_000;
const START = Date.UTC(2020, 0, 1);

let db: TestDb;

beforeAll(async () => {
  db = await startTestDb();
});

afterAll(async () => {
  await db.close();
});

beforeEach(async () => {
  await db.pool.query('truncate rounds');
});

async function app() {
  const ctx: Ctx = { config: loadConfig({}), pool: () => db.pool, fetch: (async () => new Response('{}')) as typeof fetch };
  return createApp(ctx);
}

async function seed(count: number) {
  for (let i = 0; i < count; i++) {
    const opens = new Date(START + i * ROUND_MS);
    await upsertRound(db.pool, { id: `r-${i}`, opens_at: opens, closes_at: new Date(opens.getTime() + ROUND_MS) });
  }
}

describe('GET /api/rounds', () => {
  it('returns an empty list when the cache has no rounds', async () => {
    const res = await request(await app()).get('/api/rounds');
    expect(res.status).toBe(200);
    expect(res.body).toEqual([]);
  });

  it('lists the newest rounds first and returns 12 by default', async () => {
    await seed(13);
    const res = await request(await app()).get('/api/rounds');
    expect(res.status).toBe(200);
    expect(res.body).toHaveLength(12);
    expect(res.body.map((r: { id: string }) => r.id)[0]).toBe('r-12');
    expect(res.body.map((r: { id: string }) => r.id)[11]).toBe('r-1');
  });

  it('honours limit up to 50 and returns every round when there are fewer', async () => {
    await seed(13);
    expect((await request(await app()).get('/api/rounds?limit=3')).body).toHaveLength(3);
    expect((await request(await app()).get('/api/rounds?limit=50')).body).toHaveLength(13);
  });

  it('rejects a limit outside 1 to 50 with the error shape', async () => {
    for (const bad of ['0', '51', '-1', '1.5', 'abc', '', '1&limit=2']) {
      const res = await request(await app()).get(`/api/rounds?limit=${bad}`);
      expect(res.status, bad).toBe(400);
      expect(res.body.error).toMatchObject({ code: 'INVALID_LIMIT' });
      expect(res.body.error.hint).toBeTruthy();
    }
  });

  it('rejects a repeated limit parameter', async () => {
    const res = await request(await app()).get('/api/rounds?limit=1&limit=2');
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('INVALID_LIMIT');
  });

  it('gives an unscored round a null result, null ghostDir and null refs', async () => {
    await seed(1);
    const res = await request(await app()).get('/api/rounds');
    expect(res.body).toEqual([
      {
        id: 'r-0',
        state: 'closed',
        opensAt: '2020-01-01T00:00:00Z',
        closesAt: '2020-01-01T00:05:00Z',
        commit: null,
        ghostDir: null,
        result: null,
        resultRef: null,
      },
    ]);
  });

  it('reports a scored round with its result, ghost call and result ref', async () => {
    await upsertRound(db.pool, {
      id: 'r-scored',
      opens_at: new Date(START),
      closes_at: new Date(START + ROUND_MS),
      commit_seq: '1055',
      commit_ts: '1764929110.000000000',
      move_bps: -12,
      ghost_dir: 'DOWN',
      result: 'ok',
      reveal_seq: '1056',
      result_seq: '1057',
      result_ts: '1764929200.000000000',
    });
    const res = await request(await app()).get('/api/rounds');
    const [row] = res.body;
    expect(row).toMatchObject({
      id: 'r-scored',
      state: 'revealed',
      ghostDir: 'DOWN',
      result: { status: 'ok', moveBps: -12, flat: false, ghostCorrect: true },
      commit: { topicId: '0.0.1001', sequence: 1055, consensusTimestamp: '1764929110.000000000' },
      resultRef: {
        topicId: '0.0.1002',
        sequence: 1057,
        consensusTimestamp: '1764929200.000000000',
        url: 'https://hashscan.io/testnet/topic/0.0.1002?s=1057',
      },
    });
  });

  it('marks a voided round with a void result and no moveBps', async () => {
    await upsertRound(db.pool, {
      id: 'r-void',
      opens_at: new Date(START),
      closes_at: new Date(START + ROUND_MS),
      void_reason: 'quote_unavailable',
    });
    const res = await request(await app()).get('/api/rounds');
    expect(res.body[0]).toMatchObject({
      state: 'void',
      result: { status: 'void', moveBps: null, flat: null, ghostCorrect: null },
    });
  });
});
