import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { FortunesRow, RoundsRow } from '@ghost/store';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';

function round(over: Partial<RoundsRow> & { id: string }): RoundsRow {
  return {
    opens_at: new Date('2026-12-05T10:00:00Z'),
    closes_at: new Date('2026-12-05T10:05:00Z'),
    status: 'settled',
    commit_seq: null,
    commit_ts: null,
    open_quote: null,
    close_quote: null,
    move_bps: null,
    ghost_dir: null,
    ghost_pup: null,
    brier: null,
    result: null,
    void_reason: null,
    reveal_seq: null,
    result_seq: null,
    result_ts: null,
    plan: null,
    swap_tx: null,
    swap_error: null,
    ...over,
  };
}

function ok(id: string, ghost_dir: string, move_bps: number, ghost_pup: string, brier: string, closes = '2026-12-05T10:05:00Z'): RoundsRow {
  return round({ id, result: 'ok', ghost_dir, move_bps, ghost_pup, brier, closes_at: new Date(closes) });
}

function voided(id: string, void_reason: string): RoundsRow {
  return round({ id, result: 'void', void_reason });
}

function fortune(id: string, status: string, outcome: string | null): FortunesRow {
  return {
    id,
    buyer_account: null,
    payment_tx: null,
    created_at: new Date('2026-12-05T10:00:00Z'),
    commit_seq: null,
    commit_ts: null,
    deadline: null,
    status,
    claim_json: null,
    reveal_seq: null,
    result_seq: null,
    close_quote: null,
    outcome,
  };
}

// A fake pool that answers the two store queries by table name, or fails when given an error.
async function app(rounds: RoundsRow[], fortunes: FortunesRow[] = [], failWith?: Error) {
  const pool = {
    query: async (sql: string) => {
      if (failWith) throw failWith;
      return { rows: sql.includes('from rounds') ? rounds : fortunes };
    },
  } as unknown as Pool;
  const ctx: Ctx = { config: loadConfig({}), pool: () => pool, fetch: fetch };
  return createApp(ctx);
}

const SIX_ROUNDS = [
  ok('r-1', 'UP', 50, '0.6', '0.16', '2026-12-05T10:05:00Z'),
  ok('r-2', 'DOWN', -40, '0.3', '0.09', '2026-12-05T10:10:00Z'),
  ok('r-3', 'UP', -30, '0.7', '0.49', '2026-12-05T10:15:00Z'),
  ok('r-4', 'FLAT', 2, '0.6', '0.36', '2026-12-05T10:20:00Z'),
  voided('r-5', 'quote_unavailable'),
  voided('r-6', 'duplicate_commit'),
];
const FORTUNES = [
  fortune('f-00000001', 'revealed', 'hit'),
  fortune('f-00000002', 'revealed', 'hit'),
  fortune('f-00000003', 'revealed', 'miss'),
  fortune('f-00000004', 'sealed', null),
];

describe('GET /api/ghost/stats', () => {
  it('counts the six-round fixture: quote voids are excluded, duplicate commits count as losses', async () => {
    const res = await request(await app(SIX_ROUNDS, FORTUNES)).get('/api/ghost/stats');
    expect(res.status).toBe(200);
    expect(res.body.record).toEqual({
      w: 2,
      l: 2,
      t: 1,
      n: 5,
      brier: 0.275,
      fortuneHit: '2/3',
      updated: '2026-12-05T10:20:00Z',
    });
    expect(res.body.record.n).toBe(res.body.record.w + res.body.record.l + res.body.record.t);
    expect(res.body.fortune).toEqual({ hit: 2, n: 3 });
  });

  it('treats a +2 bps move as not UP in the calibration sample, and empty bins have null upRate', async () => {
    const res = await request(await app(SIX_ROUNDS, FORTUNES)).get('/api/ghost/stats');
    const bin = res.body.calibration.find((b: { bin: string }) => b.bin === '0.60-0.70');
    expect(bin).toEqual({ bin: '0.60-0.70', n: 2, upRate: 0.5 });
    expect(res.body.calibration).toHaveLength(10);
    expect(res.body.calibration.find((b: { bin: string }) => b.bin === '0.00-0.10')).toEqual({
      bin: '0.00-0.10',
      n: 0,
      upRate: null,
    });
  });

  it('counts 250 scored rounds as n 250', async () => {
    const rounds = Array.from({ length: 250 }, (_, i) => ok(`r-${i}`, 'UP', 10, '0.5', '0.25'));
    const res = await request(await app(rounds)).get('/api/ghost/stats');
    expect(res.body.record.n).toBe(250);
    expect(res.body.record.w).toBe(250);
  });

  it('rounds the stored brier to 3 decimals', async () => {
    const res = await request(await app([ok('r-1', 'UP', 10, '0.5', '0.23149')])).get('/api/ghost/stats');
    expect(res.body.record.brier).toBe(0.231);
  });

  it('gives null brier, null updated and no calibration when nothing is scored', async () => {
    const res = await request(await app([round({ id: 'r-open' }), voided('r-void', 'quote_unavailable')])).get('/api/ghost/stats');
    expect(res.status).toBe(200);
    expect(res.body.record).toMatchObject({ w: 0, l: 0, t: 0, n: 0, brier: null, updated: null });
    expect(res.body.calibration).toEqual([]);
  });

  it('answers an empty database with zero counts', async () => {
    const res = await request(await app([])).get('/api/ghost/stats');
    expect(res.status).toBe(200);
    expect(res.body.record).toEqual({ w: 0, l: 0, t: 0, n: 0, brier: null, fortuneHit: '0/0', updated: null });
    expect(res.body.calibration).toEqual([]);
    expect(res.body.fortune).toEqual({ hit: 0, n: 0 });
  });

  it('returns INTERNAL with no partial body when the database fails', async () => {
    const res = await request(await app([], [], new Error('connection refused'))).get('/api/ghost/stats');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body).not.toHaveProperty('record');
  });

  it('leaves a revealed fortune with no result out of the hit rate', async () => {
    const fortunes = [fortune('f-1', 'revealed', 'hit'), fortune('f-2', 'revealed', null), fortune('f-3', 'void', null)];
    const res = await request(await app([], fortunes)).get('/api/ghost/stats');
    expect(res.body.fortune).toEqual({ hit: 1, n: 1 });
    expect(res.body.record.fortuneHit).toBe('1/1');
  });

  it('never counts a void fortune, even with an outcome, as a hit or a miss', async () => {
    const fortunes = [fortune('f-1', 'void', 'hit'), fortune('f-2', 'void', 'miss')];
    const res = await request(await app([], fortunes)).get('/api/ghost/stats');
    expect(res.body.fortune).toEqual({ hit: 0, n: 0 });
    expect(res.body.record.fortuneHit).toBe('0/0');
  });

  it('returns exactly the documented top-level and record keys', async () => {
    const res = await request(await app(SIX_ROUNDS, FORTUNES)).get('/api/ghost/stats');
    expect(Object.keys(res.body).sort()).toEqual(['calibration', 'fortune', 'ghostAccount', 'name', 'record', 'topics']);
    expect(Object.keys(res.body.record).sort()).toEqual(['brier', 'fortuneHit', 'l', 'n', 't', 'updated', 'w']);
    expect(res.body.topics).toEqual({ commits: '0.0.1001', rounds: '0.0.1002', ledger: '0.0.1003' });
    expect(res.body.ghostAccount).toBe('0.0.1000');
  });
});
