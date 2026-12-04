import request from 'supertest';
import { describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import type { LedgerRow } from '@ghost/store';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';

const TX = '0.0.123456@1764929110.000000000';
const TX_URL = 'https://hashscan.io/testnet/transaction/0.0.123456-1764929110-000000000';

function row(over: Partial<LedgerRow> & { seq: string }): LedgerRow {
  return {
    consensus_ts: '1764929110.123456789',
    kind: 'revenue',
    source: 'entry',
    amount_tinybar: '50000000',
    unit: 'tinybar',
    counterparty: '0.0.100',
    payee: null,
    tx: TX,
    ref: 'r-2026-12-05T10:05Z',
    is_team: false,
    ...over,
  };
}

async function app(rows: LedgerRow[], env: NodeJS.ProcessEnv = { TEAM_ACCOUNTS: '0.0.111,0.0.222' }) {
  const pool = { query: async () => ({ rows }) } as unknown as Pool;
  const ctx: Ctx = { config: loadConfig(env), pool: () => pool, fetch: fetch };
  return createApp(ctx);
}

describe('GET /api/ledger', () => {
  it('totals only outside tinybar revenue and reports payers and team flags', async () => {
    const rows = [
      row({ seq: '1' }),
      row({ seq: '2' }),
      row({ seq: '3', counterparty: '0.0.111' }),
      row({ seq: '4', kind: 'cost', amount_tinybar: '1000000', counterparty: null, payee: '0.0.200' }),
    ];
    const res = await request(await app(rows)).get('/api/ledger');
    expect(res.status).toBe(200);
    expect(res.body.totals).toEqual({
      revenueTinybar: '100000000',
      costTinybar: '1000000',
      netTinybar: '99000000',
      gasCostWei: '0',
      distinctOutsidePayers: 1,
    });
    expect(res.body.entries[2]).toMatchObject({ sequence: 3, isTeam: true });
    expect(res.body.entries[0]).toMatchObject({ isTeam: false });
    expect(res.body.teamAccounts).toEqual(['0.0.111', '0.0.222']);
  });

  it('marks a row as team when is_team is set even if its counterparty is not configured', async () => {
    const res = await request(await app([row({ seq: '1', is_team: true, counterparty: '0.0.999' })])).get('/api/ledger');
    expect(res.body.entries[0].isTeam).toBe(true);
    expect(res.body.totals.revenueTinybar).toBe('0');
  });

  it('lists wei costs with unit wei and keeps them out of tinybar totals', async () => {
    const res = await request(
      await app([row({ seq: '1', kind: 'cost', source: 'gas', unit: 'wei', amount_tinybar: '21000', counterparty: null })]),
    ).get('/api/ledger');
    expect(res.body.entries[0]).toMatchObject({ unit: 'wei', amountTinybar: '21000' });
    expect(res.body.totals).toEqual({
      revenueTinybar: '0',
      costTinybar: '0',
      netTinybar: '0',
      gasCostWei: '21000',
      distinctOutsidePayers: 0,
    });
  });

  it('keeps refund cost rows with a null counterparty and a payee, and counts them as cost', async () => {
    const res = await request(
      await app([row({ seq: '1', kind: 'cost', source: 'refund', amount_tinybar: '50000000', counterparty: null, payee: '0.0.123456' })]),
    ).get('/api/ledger');
    expect(res.body.entries[0]).toMatchObject({ counterparty: null, payee: '0.0.123456', isTeam: false });
    expect(res.body.totals.costTinybar).toBe('50000000');
  });

  it('builds the HashScan URL from tx and returns null for a missing or malformed tx', async () => {
    const res = await request(
      await app([row({ seq: '1' }), row({ seq: '2', tx: null }), row({ seq: '3', tx: '0.0.1@12.34' })]),
    ).get('/api/ledger');
    expect(res.body.entries[0].url).toBe(TX_URL);
    expect(res.body.entries[1].url).toBeNull();
    expect(res.body.entries[2].url).toBeNull();
  });

  it('sums amounts beyond 2^53 without precision loss', async () => {
    const res = await request(
      await app([row({ seq: '1', amount_tinybar: '100000000000000000000' }), row({ seq: '2', amount_tinybar: '1' })]),
    ).get('/api/ledger');
    expect(res.body.totals.revenueTinybar).toBe('100000000000000000001');
  });

  it('orders entries by seq ascending', async () => {
    const res = await request(await app([row({ seq: '10' }), row({ seq: '2' }), row({ seq: '1' })])).get('/api/ledger');
    expect(res.body.entries.map((e: { sequence: number }) => e.sequence)).toEqual([1, 2, 10]);
  });

  it('returns zero-string totals and no entries for an empty ledger', async () => {
    const res = await request(await app([])).get('/api/ledger');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      entries: [],
      totals: {
        revenueTinybar: '0',
        costTinybar: '0',
        netTinybar: '0',
        gasCostWei: '0',
        distinctOutsidePayers: 0,
      },
      teamAccounts: ['0.0.111', '0.0.222'],
    });
  });
});
