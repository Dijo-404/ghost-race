import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Pool } from 'pg';
import { startTestDb, type TestDb } from '@ghost/store/testing';
import { loadConfig } from '../config.js';
import type { Ctx } from '../ctx.js';
import { priceOf, type ApplyEnv } from './apply.js';
import { nextDelay, runLoop } from './index.js';
import { resetCache } from './reset.js';
import { applyPage, syncOnce } from './sync.js';
import type { MirrorMessage } from '@ghost/protocol/mirror';

const MIRROR = 'https://mirror.test';
const COMMITS = '0.0.1001';
const ROUNDS = '0.0.1002';
const LEDGER = '0.0.1003';
const R1 = 'r-2026-12-05T10:05Z';
const R2 = 'r-2026-12-05T10:10Z';
const R3 = 'r-2026-12-05T10:15Z';
const F1 = 'f-1a2b3c4d';
const PLAYER = '0.0.123456';
const PAY1 = '0.0.123456@1764929110.000000000';
const PAY2 = '0.0.123456@1764929410.000000000';
const PAY3 = '0.0.123456@1764929810.000000000';
const HEX = 'a'.repeat(64);
const SALT = 'b'.repeat(64);
const TX = `0x${'c'.repeat(64)}`;

type Fixture = { topic: string; body: unknown };

function roundMessages(id: string, opens: string, closes: string, n: number): Fixture[] {
  return [
    { topic: COMMITS, body: { v: 1, type: 'commit', game: 'race', id, ghost: 'moth.parent.eth', commitment: HEX, opensAt: opens, closesAt: closes } },
    { topic: COMMITS, body: { v: 1, type: 'reveal', id, plan: { dir: 'UP', pUp: 0.55, sizeUsd: 5, maxSlipBps: 50 }, salt: SALT, swapTx: TX, swapError: null } },
    { topic: ROUNDS, body: { v: 1, type: 'quote', id, phase: 'open', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut: `341255000${n}`, quoteId: `q-o-${n}`, requestedAt: opens } },
    { topic: ROUNDS, body: { v: 1, type: 'quote', id, phase: 'close', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut: '3413000000', quoteId: `q-c-${n}`, requestedAt: closes } },
    { topic: ROUNDS, body: { v: 1, type: 'pick', id, player: PLAYER, choice: 'UP', paymentTx: [PAY1, PAY2, PAY3][n - 1] } },
    { topic: ROUNDS, body: { v: 1, type: 'result', id, status: 'ok', moveBps: 12, flat: false, ghostDir: 'UP', ghostCorrect: true, brier: 0.2025 } },
  ];
}

function scenario(): Fixture[] {
  const out: Fixture[] = [
    ...roundMessages(R1, '2026-12-05T10:05:00Z', '2026-12-05T10:10:00Z', 1),
    ...roundMessages(R2, '2026-12-05T10:10:00Z', '2026-12-05T10:15:00Z', 2),
    ...roundMessages(R3, '2026-12-05T10:15:00Z', '2026-12-05T10:20:00Z', 3),
  ];
  out.push(
    { topic: COMMITS, body: { v: 1, type: 'commit', game: 'fortune', id: F1, ghost: 'moth.parent.eth', commitment: HEX, opensAt: '2026-12-05T10:07:31Z', closesAt: '2026-12-06T10:07:31Z' } },
    { topic: COMMITS, body: { v: 1, type: 'reveal', game: 'fortune', id: F1, plan: { asset: 'ETH', cmp: 'lt', threshold: '3400.00', deadline: '2026-12-06T10:07:31Z', text: 'ETH under 3400' }, salt: SALT } },
    { topic: COMMITS, body: { garbage: true } },
    { topic: ROUNDS, body: { v: 1, type: 'quote', id: F1, phase: 'close', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut: '3380120000', quoteId: 'q-f', requestedAt: '2026-12-06T10:07:31Z' } },
    { topic: ROUNDS, body: { v: 1, type: 'result', id: F1, status: 'ok', hit: true, price: '3380.12' } },
    { topic: ROUNDS, body: { v: 1, type: 'settle', id: R1, player: PLAYER, outcome: 'ghost_wins', refundTx: null } },
    { topic: ROUNDS, body: { nope: 1 } },
    { topic: LEDGER, body: { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '50000000', unit: 'tinybar', payer: PLAYER, tx: PAY1, ref: R1 } },
    { topic: LEDGER, body: { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '50000000', unit: 'tinybar', payer: PLAYER, tx: PAY2, ref: R2 } },
    { topic: LEDGER, body: { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '50000000', unit: 'tinybar', payer: '0.0.777', tx: PAY2, ref: R3 } },
    { topic: LEDGER, body: { v: 1, type: 'ledger', kind: 'cost', source: 'gas', amount: '123', unit: 'wei', tx: '0.0.1@1764929500.000000000', ref: R1 } },
    { topic: LEDGER, body: { v: 1, type: 'ledger', kind: 'cost', source: 'refund', amount: '50000000', unit: 'tinybar', payee: PLAYER, ref: R1 } },
  );
  return out;
}

interface FakeMirror {
  fetch: typeof fetch;
  down: Set<string>;
  requests: number;
}

// Sequence numbers count per topic, like Hedera. Consensus timestamps count across all topics so picks stay unique.
function fakeMirror(fixtures: Fixture[]): FakeMirror {
  const served = fixtures.map((f, i) => ({
    topic: f.topic,
    seq: fixtures.slice(0, i + 1).filter((g) => g.topic === f.topic).length,
    consensusTimestamp: `1764929${String(i + 1).padStart(3, '0')}.000000000`,
    message: Buffer.from(typeof f.body === 'string' ? f.body : JSON.stringify(f.body)).toString('base64'),
  }));
  const mirror: FakeMirror = {
    down: new Set(),
    requests: 0,
    fetch: (async (input: string | URL | Request) => {
      mirror.requests++;
      const url = new URL(String(input));
      const parts = url.pathname.split('/');
      const topic = parts[4] ?? '';
      if (mirror.down.has(topic)) return new Response('busy', { status: 500 });
      const own = served.filter((s) => s.topic === topic);
      if (parts[6] !== undefined) {
        const one = own.find((s) => s.seq === Number(parts[6]));
        if (!one) return new Response('missing', { status: 404 });
        return Response.json({ sequence_number: one.seq, consensus_timestamp: one.consensusTimestamp, message: one.message });
      }
      const after = Number(url.searchParams.get('sequencenumber')?.replace('gt:', '') ?? 0);
      const all = own.filter((s) => s.seq > after);
      const page = all.slice(0, 10);
      const last = page.at(-1)?.seq;
      const next = all.length > 10 && last !== undefined ? `${MIRROR}/api/v1/topics/${topic}/messages?order=asc&sequencenumber=gt:${last}&limit=100` : null;
      return Response.json({
        messages: page.map((s) => ({ sequence_number: s.seq, consensus_timestamp: s.consensusTimestamp, message: s.message })),
        links: { next },
      });
    }) as typeof fetch,
  };
  return mirror;
}

function ctxFor(db: TestDb, mirror: FakeMirror): Ctx {
  const config = loadConfig({ MIRROR_NODE_URL: MIRROR, TOPIC_COMMITS: COMMITS, TOPIC_ROUNDS: ROUNDS, TOPIC_LEDGER: LEDGER });
  return { config, pool: () => db.pool, fetch: (input, init) => mirror.fetch(input, init) };
}

async function snapshot(pool: Pool) {
  const q = async (sql: string) => (await pool.query(sql)).rows;
  return {
    rounds: await q('select * from rounds order by id'),
    ledger: await q('select * from ledger order by seq'),
    picks: await q('select id, round_id, payment_tx, hcs_ts from picks order by id'),
    fortunes: await q('select id, status, claim_json, reveal_seq, result_seq, close_quote, outcome, buyer_account, payment_tx, commit_seq from fortunes order by id'),
  };
}

async function seedApiRows(pool: Pool) {
  await pool.query(
    "insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1, $2, 'UP', $3, '1764929110')",
    [R1, PLAYER, PAY1],
  );
  await pool.query(
    "insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1, $2, 'UP', $3, '1764929410')",
    [R2, PLAYER, PAY2],
  );
  await pool.query(
    "insert into fortunes (id, buyer_account, payment_tx, commit_seq, commit_ts, deadline) values ($1, $2, 'pay-f', 3, '1764929003.000000000', '2026-12-06T10:07:31Z')",
    [F1, PLAYER],
  );
}

const ENV: ApplyEnv = { teamAccounts: [], network: 'testnet', topics: { commits: COMMITS, rounds: ROUNDS, ledger: LEDGER } };
const LEDGER_ENTRY = { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '50000000', unit: 'tinybar', payer: PLAYER, tx: PAY1, ref: R1 };
const at = (topicId: string, sequence: number, body: unknown): MirrorMessage => ({
  topicId,
  sequence,
  consensusTimestamp: `1764929${String(sequence).padStart(3, '0')}.000000000`,
  body,
});

let db: TestDb;

beforeEach(async () => {
  db = await startTestDb();
  await seedApiRows(db.pool);
});

afterEach(async () => {
  await db.close();
  vi.restoreAllMocks();
});

describe('indexer apply rules', () => {
  it('builds the cache from three topics in one cycle', async () => {
    const mirror = fakeMirror(scenario());
    await syncOnce(ctxFor(db, mirror));

    const rounds = await db.pool.query('select id, move_bps, ghost_dir, result, result_seq, open_quote, close_quote, plan, swap_tx, reveal_seq, ghost_pup, commit_seq, commit_ts from rounds order by id');
    expect(rounds.rows.map((r) => r.id)).toEqual([R1, R2, R3]);
    expect(rounds.rows[0]).toMatchObject({ move_bps: 12, ghost_dir: 'UP', result: 'ok', commit_seq: '1', commit_ts: '1764929001.000000000', reveal_seq: '2', ghost_pup: '0.55', swap_tx: TX, result_seq: '4' });
    const ref = (topicId: string, sequence: number, consensusTimestamp: string) => ({
      topicId,
      sequence,
      consensusTimestamp,
      url: `https://hashscan.io/testnet/topic/${topicId}?s=${sequence}`,
    });
    expect(rounds.rows[0].open_quote).toEqual({ price: '3412.550001', quoteId: 'q-o-1', ref: ref(ROUNDS, 1, '1764929003.000000000') });
    expect(rounds.rows[0].close_quote).toEqual({ price: '3413', quoteId: 'q-c-1', ref: ref(ROUNDS, 2, '1764929004.000000000') });

    const ledger = await db.pool.query('select seq, kind, source, amount_tinybar, unit, counterparty, payee, is_team from ledger order by seq');
    expect(ledger.rows).toHaveLength(5);
    expect(ledger.rows[0]).toMatchObject({ kind: 'revenue', amount_tinybar: '50000000', unit: 'tinybar', counterparty: PLAYER, is_team: false });
    expect(ledger.rows[3]).toMatchObject({ source: 'gas', amount_tinybar: '123', unit: 'wei', counterparty: null });

    const picks = await db.pool.query('select payment_tx, hcs_ts from picks order by id');
    expect(picks.rows).toEqual([
      { payment_tx: PAY1, hcs_ts: '1764929005.000000000' },
      { payment_tx: PAY2, hcs_ts: '1764929011.000000000' },
    ]);

    const fortune = await db.pool.query('select status, claim_json, reveal_seq, close_quote, outcome, result_seq, buyer_account, payment_tx from fortunes where id = $1', [F1]);
    expect(fortune.rows[0]).toMatchObject({ status: 'revealed', reveal_seq: '8', outcome: 'hit', result_seq: '14', buyer_account: PLAYER, payment_tx: 'pay-f' });
    expect(fortune.rows[0].claim_json).toMatchObject({ asset: 'ETH' });
    expect(fortune.rows[0].close_quote).toEqual({ price: '3380.12', quoteId: 'q-f', ref: ref(ROUNDS, 13, '1764929022.000000000') });

    const cursor = await db.pool.query('select topic_id, last_seq from cursor order by topic_id');
    expect(cursor.rows.map((r) => r.topic_id)).toEqual([COMMITS, LEDGER, ROUNDS].sort());
  });

  it('pages of 10 over the same messages give the same cache as one page', async () => {
    const fixtures = scenario();
    expect(fixtures.length).toBeGreaterThanOrEqual(30);
    const mirror = fakeMirror(fixtures);
    const ctx = ctxFor(db, mirror);
    await syncOnce(ctx, 10);
    const paged = await snapshot(db.pool);
    expect(mirror.requests).toBeGreaterThan(3);

    await resetCache(db.pool);
    await syncOnce(ctx);
    expect(await snapshot(db.pool)).toEqual(paged);
  });

  it('keeps the first commit and marks a second as duplicate_commit', async () => {
    const fixtures: Fixture[] = [
      { topic: COMMITS, body: { v: 1, type: 'commit', game: 'race', id: R3, ghost: 'g.eth', commitment: HEX, opensAt: '2026-12-05T10:15:00Z', closesAt: '2026-12-05T10:20:00Z' } },
      { topic: COMMITS, body: { v: 1, type: 'commit', game: 'race', id: R3, ghost: 'g.eth', commitment: 'd'.repeat(64), opensAt: '2026-12-05T10:15:00Z', closesAt: '2026-12-05T10:20:00Z' } },
      { topic: ROUNDS, body: { v: 1, type: 'result', id: R3, status: 'void', reason: 'quote_unavailable' } },
    ];
    await syncOnce(ctxFor(db, fakeMirror(fixtures)));
    const row = (await db.pool.query('select commit_seq, commit_ts, void_reason, result from rounds where id = $1', [R3])).rows[0];
    expect(row).toEqual({ commit_seq: '1', commit_ts: '1764929001.000000000', void_reason: 'duplicate_commit', result: 'void' });
  });

  it('a duplicate commit stays void when an ok result follows it', async () => {
    const first = at(COMMITS, 1, { v: 1, type: 'commit', game: 'race', id: R3, ghost: 'g.eth', commitment: HEX, opensAt: '2026-12-05T10:15:00Z', closesAt: '2026-12-05T10:20:00Z' });
    const second = at(COMMITS, 2, { v: 1, type: 'commit', game: 'race', id: R3, ghost: 'g.eth', commitment: 'd'.repeat(64), opensAt: '2026-12-05T10:15:00Z', closesAt: '2026-12-05T10:20:00Z' });
    const result = at(ROUNDS, 3, { v: 1, type: 'result', id: R3, status: 'ok', moveBps: 12, flat: false, ghostDir: 'UP', ghostCorrect: true, brier: 0.2025 });
    await applyPage(db.pool, ENV, COMMITS, [first, second]);
    await applyPage(db.pool, ENV, ROUNDS, [result]);
    const live = await snapshot(db.pool);
    const row = (await db.pool.query('select result, void_reason, move_bps, brier, result_seq from rounds where id = $1', [R3])).rows[0];
    expect(row).toEqual({ result: 'void', void_reason: 'duplicate_commit', move_bps: null, brier: null, result_seq: '3' });

    await resetCache(db.pool);
    await applyPage(db.pool, ENV, COMMITS, [first, second]);
    await applyPage(db.pool, ENV, ROUNDS, [result]);
    expect(await snapshot(db.pool)).toEqual(live);
  });

  it('a late duplicate commit voids a round that already has an ok result, same as a rebuild', async () => {
    const first = at(COMMITS, 1, { v: 1, type: 'commit', game: 'race', id: R3, ghost: 'g.eth', commitment: HEX, opensAt: '2026-12-05T10:15:00Z', closesAt: '2026-12-05T10:20:00Z' });
    const second = at(COMMITS, 2, { v: 1, type: 'commit', game: 'race', id: R3, ghost: 'g.eth', commitment: 'd'.repeat(64), opensAt: '2026-12-05T10:15:00Z', closesAt: '2026-12-05T10:20:00Z' });
    const result = at(ROUNDS, 3, { v: 1, type: 'result', id: R3, status: 'ok', moveBps: 12, flat: false, ghostDir: 'UP', ghostCorrect: true, brier: 0.2025 });
    await applyPage(db.pool, ENV, COMMITS, [first]);
    await applyPage(db.pool, ENV, ROUNDS, [result]);
    await applyPage(db.pool, ENV, COMMITS, [second]);
    const live = await snapshot(db.pool);
    const row = (await db.pool.query('select result, void_reason, move_bps, result_seq from rounds where id = $1', [R3])).rows[0];
    expect(row).toEqual({ result: 'void', void_reason: 'duplicate_commit', move_bps: null, result_seq: '3' });

    await resetCache(db.pool);
    await applyPage(db.pool, ENV, COMMITS, [first, second]);
    await applyPage(db.pool, ENV, ROUNDS, [result]);
    expect(await snapshot(db.pool)).toEqual(live);
  });

  it('keeps the first quote by sequence for each round phase', async () => {
    const quote = (seq: number, phase: 'open' | 'close', quoteId: string, amountOut: string) =>
      at(ROUNDS, seq, { v: 1, type: 'quote', id: R3, phase, chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut, quoteId, requestedAt: '2026-12-05T10:15:00Z' });
    await applyPage(db.pool, ENV, ROUNDS, [quote(2, 'open', 'q-late', '3500000000'), quote(1, 'open', 'q-first', '3412550001'), quote(3, 'open', 'q-later', '3600000000')]);
    await applyPage(db.pool, ENV, ROUNDS, [quote(4, 'close', 'c-first', '3413000000'), quote(5, 'close', 'c-second', '3414000000')]);
    const row = (await db.pool.query('select open_quote->>\'quoteId\' as open_id, open_quote->>\'price\' as open_price, close_quote->>\'quoteId\' as close_id from rounds where id = $1', [R3])).rows[0];
    expect(row).toEqual({ open_id: 'q-first', open_price: '3412.550001', close_id: 'c-first' });
  });

  it('keeps the first fortune close quote by sequence, out of order, and rebuilds to the same cache', async () => {
    const quote = (seq: number, quoteId: string, amountOut: string) =>
      at(ROUNDS, seq, { v: 1, type: 'quote', id: F1, phase: 'close', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut, quoteId, requestedAt: '2026-12-06T10:07:31Z' });
    const q4 = quote(4, 'q-f4', '3380120000');
    const q5 = quote(5, 'q-f5', '3390000000');
    const q6 = quote(6, 'q-f6', '3400000000');
    await applyPage(db.pool, ENV, ROUNDS, [q5]);
    await applyPage(db.pool, ENV, ROUNDS, [q4]);
    await applyPage(db.pool, ENV, ROUNDS, [q6]);
    const row = (await db.pool.query("select close_quote->>'quoteId' as id, close_quote->'ref'->>'sequence' as seq, close_quote->>'price' as price from fortunes where id = $1", [F1])).rows[0];
    expect(row).toEqual({ id: 'q-f4', seq: '4', price: '3380.12' });
    const live = await snapshot(db.pool);

    await resetCache(db.pool);
    await applyPage(db.pool, ENV, ROUNDS, [q4, q5, q6]);
    expect(await snapshot(db.pool)).toEqual(live);
  });

  it('marks a void fortune result as void and keeps its result_seq', async () => {
    const fixtures: Fixture[] = [{ topic: ROUNDS, body: { v: 1, type: 'result', id: F1, status: 'void', reason: 'quote_unavailable' } }];
    await syncOnce(ctxFor(db, fakeMirror(fixtures)));
    const row = (await db.pool.query('select status, outcome, result_seq from fortunes where id = $1', [F1])).rows[0];
    expect(row).toEqual({ status: 'void', outcome: null, result_seq: '1' });
  });

  it('skips garbage and oversize messages, logs them, and still advances the cursor', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fixtures: Fixture[] = [
      { topic: LEDGER, body: { v: 1, type: 'bogus' } },
      { topic: LEDGER, body: { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '1', unit: 'tinybar', junk: 'x'.repeat(1100) } },
    ];
    await syncOnce(ctxFor(db, fakeMirror(fixtures)));
    expect(warn).toHaveBeenCalledTimes(2);
    expect(String(warn.mock.calls[1]?.[0])).toContain('exceeds 1024 bytes');
    expect((await db.pool.query('select count(*)::int as n from ledger')).rows[0].n).toBe(0);
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [LEDGER])).rows[0]?.last_seq).toBe('2');
  });

  it('skips a body that is not JSON, reads past it, and keeps the rest of its topic', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const round = roundMessages(R3, '2026-12-05T10:15:00Z', '2026-12-05T10:20:00Z', 3);
    const fixtures: Fixture[] = [
      ...round.slice(0, 1),
      { topic: COMMITS, body: 'not json at all' },
      ...round.slice(1, 2),
      { topic: LEDGER, body: LEDGER_ENTRY },
    ];
    await syncOnce(ctxFor(db, fakeMirror(fixtures)));
    expect((await db.pool.query('select reveal_seq from rounds where id = $1', [R3])).rows[0].reveal_seq).toBe('3');
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [COMMITS])).rows[0].last_seq).toBe('3');
    expect((await db.pool.query('select count(*)::int as n from ledger')).rows[0].n).toBe(1);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(`${COMMITS} #2`);
  });

  it('skips a row the database rejects and still advances the cursor', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fixtures: Fixture[] = [
      { topic: ROUNDS, body: { v: 1, type: 'result', id: R1, status: 'ok', moveBps: 3000000000, flat: false, ghostDir: 'UP', ghostCorrect: true, brier: 0.2 } },
      { topic: LEDGER, body: LEDGER_ENTRY },
    ];
    await syncOnce(ctxFor(db, fakeMirror(fixtures)));
    expect((await db.pool.query('select count(*)::int as n from rounds')).rows[0].n).toBe(0);
    expect((await db.pool.query('select count(*)::int as n from ledger')).rows[0].n).toBe(1);
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [ROUNDS])).rows[0].last_seq).toBe('1');
    expect(String(warn.mock.calls[0]?.[0])).toContain('out of range');
  });

  it('applying the same page twice creates no duplicate ledger rows', async () => {
    const page: MirrorMessage[] = [
      { sequence: 1, consensusTimestamp: '1764929001.000000000', topicId: LEDGER, body: { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '50000000', unit: 'tinybar', payer: PLAYER, tx: PAY1, ref: R1 } },
    ];
    await applyPage(db.pool, ENV, LEDGER, page);
    await applyPage(db.pool, ENV, LEDGER, page);
    expect((await db.pool.query('select count(*)::int as n from ledger')).rows[0].n).toBe(1);
  });

  it.each([
    ['commit on rounds', ROUNDS, { v: 1, type: 'commit', game: 'race', id: R1, ghost: 'g.eth', commitment: HEX, opensAt: '2026-12-05T10:05:00Z', closesAt: '2026-12-05T10:10:00Z' }],
    ['reveal on rounds', ROUNDS, { v: 1, type: 'reveal', id: R1, plan: { dir: 'UP', pUp: 0.55, sizeUsd: 5, maxSlipBps: 50 }, salt: SALT, swapTx: TX, swapError: null }],
    ['quote on commits', COMMITS, { v: 1, type: 'quote', id: R1, phase: 'open', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut: '3412550000', quoteId: 'q-x', requestedAt: '2026-12-05T10:05:00Z' }],
    ['result on commits', COMMITS, { v: 1, type: 'result', id: R1, status: 'void', reason: 'quote_unavailable' }],
    ['pick on commits', COMMITS, { v: 1, type: 'pick', id: R1, player: PLAYER, choice: 'UP', paymentTx: PAY1 }],
    ['ledger on rounds', ROUNDS, { ...LEDGER_ENTRY, amount: '9' }],
  ])('%s is logged and skipped, and the cache does not change', async (_name, topic, body) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await applyPage(db.pool, ENV, LEDGER, [at(LEDGER, 1, LEDGER_ENTRY)]);
    const before = await snapshot(db.pool);
    await applyPage(db.pool, ENV, topic, [at(topic, 1, body)]);
    expect(await snapshot(db.pool)).toEqual(before);
    expect(String(warn.mock.calls[0]?.[0])).toContain('is not carried by topic');
  });

  it('a fortune void result applied before its commit and reveal reads the same as a rebuild', async () => {
    const commitPage = [
      at(COMMITS, 1, { v: 1, type: 'commit', game: 'fortune', id: F1, ghost: 'moth.parent.eth', commitment: HEX, opensAt: '2026-12-05T10:07:31Z', closesAt: '2026-12-06T10:07:31Z' }),
      at(COMMITS, 2, { v: 1, type: 'reveal', game: 'fortune', id: F1, plan: { asset: 'ETH', cmp: 'lt', threshold: '3400.00', deadline: '2026-12-06T10:07:31Z', text: 'ETH under 3400' }, salt: SALT }),
    ];
    const roundsPage = [at(ROUNDS, 1, { v: 1, type: 'result', id: F1, status: 'void', reason: 'quote_unavailable' })];
    await applyPage(db.pool, ENV, ROUNDS, roundsPage);
    await applyPage(db.pool, ENV, COMMITS, commitPage);
    const live = await snapshot(db.pool);
    expect(live.fortunes[0]).toMatchObject({ status: 'void', result_seq: '1', reveal_seq: '2' });

    await resetCache(db.pool);
    await applyPage(db.pool, ENV, COMMITS, commitPage);
    await applyPage(db.pool, ENV, ROUNDS, roundsPage);
    expect(await snapshot(db.pool)).toEqual(live);
  });

  it('prices quotes as decimal strings without floats', () => {
    expect(priceOf('3412550000')).toBe('3412.55');
    expect(priceOf('1000000')).toBe('1');
    expect(priceOf('1234567')).toBe('1.234567');
    expect(priceOf('0')).toBe('0');
    expect(priceOf('5')).toBe('0.000005');
  });
});

describe('indexer restart and rebuild', () => {
  it('a stuck topic does not block the others, and a restart ends equal to an uninterrupted run', async () => {
    const fixtures = scenario();
    const mirror = fakeMirror(fixtures);
    const ctx = ctxFor(db, mirror);
    mirror.down.add(ROUNDS);
    await expect(syncOnce(ctx)).rejects.toThrow();
    expect((await db.pool.query('select count(*)::int as n from rounds where result is not null')).rows[0].n).toBe(0);
    expect((await db.pool.query('select count(*)::int as n from ledger')).rows[0].n).toBe(5);
    mirror.down.clear();
    await syncOnce(ctx);
    const restarted = await snapshot(db.pool);

    await resetCache(db.pool);
    await syncOnce(ctx);
    expect(restarted.rounds).toHaveLength(3);
    expect(await snapshot(db.pool)).toEqual(restarted);
  }, 20_000);

  it('a crash after the first committed page resumes from the cursor and matches an uninterrupted run', async () => {
    const fixtures = scenario();
    const mirror = fakeMirror(fixtures);
    const ctx = ctxFor(db, mirror);
    const healthy = mirror.fetch;
    let pagesLeft = 1;
    mirror.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (pagesLeft === 0) return new Response('down', { status: 500 });
      pagesLeft--;
      return healthy(input, init);
    }) as typeof fetch;
    await expect(syncOnce(ctx, 4)).rejects.toThrow();
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [COMMITS])).rows[0].last_seq).toBe('4');

    mirror.fetch = healthy;
    await syncOnce(ctx, 4);
    const resumed = await snapshot(db.pool);

    await resetCache(db.pool);
    await syncOnce(ctx);
    expect(resumed.rounds).toHaveLength(3);
    expect(await snapshot(db.pool)).toEqual(resumed);
  }, 30_000);

  it('rebuild from sequence 1 reproduces the cache and keeps API-inserted columns', async () => {
    const mirror = fakeMirror(scenario());
    const ctx = ctxFor(db, mirror);
    await syncOnce(ctx);
    const before = await snapshot(db.pool);

    await resetCache(db.pool);
    expect((await db.pool.query('select count(*)::int as n from rounds')).rows[0].n).toBe(0);
    await syncOnce(ctx);
    expect(await snapshot(db.pool)).toEqual(before);
    expect(before.picks).toHaveLength(2);
    expect(before.fortunes[0]).toMatchObject({ buyer_account: PLAYER, payment_tx: 'pay-f', commit_seq: '3' });
  });

  it('keeps retrying Mirror errors without exiting', async () => {
    const mirror = fakeMirror(scenario());
    let fails = 4;
    const realFetch = mirror.fetch;
    mirror.fetch = (async (input: string | URL | Request) => {
      if (fails > 0) {
        fails--;
        return new Response('busy', { status: 500 });
      }
      return realFetch(input);
    }) as typeof fetch;
    const controller = new AbortController();
    const waits: number[] = [];
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await runLoop(ctxFor(db, mirror), {
      signal: controller.signal,
      wait: async (ms) => {
        waits.push(ms);
        if (waits.length === 2) controller.abort();
      },
    });
    expect(waits).toEqual([1000, 5000]);
    expect((await db.pool.query('select count(*)::int as n from rounds')).rows[0].n).toBe(3);
  });

  it('a 429 from Mirror keeps the cursor where it was and does not skip messages', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const mirror = fakeMirror(scenario());
    const healthy = mirror.fetch;
    mirror.fetch = (async () => new Response('slow down', { status: 429 })) as typeof fetch;
    const ctx = ctxFor(db, mirror);
    await expect(syncOnce(ctx)).rejects.toMatchObject({ status: 429 });
    expect((await db.pool.query('select count(*)::int as n from cursor where last_seq > 0')).rows[0].n).toBe(0);
    expect(warn).not.toHaveBeenCalled();

    mirror.fetch = healthy;
    await syncOnce(ctx);
    expect((await db.pool.query('select count(*)::int as n from rounds')).rows[0].n).toBe(3);
  });

  it('a 429 on a later page keeps the cursor where it was and reads the undecodable message once healthy', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const ledgerEntry = (i: number) => ({ v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: String(i), unit: 'tinybar', payer: PLAYER, tx: PAY1, ref: R1 });
    const fixtures: Fixture[] = [
      ...Array.from({ length: 10 }, (_, i) => ({ topic: LEDGER, body: ledgerEntry(i + 1) })),
      { topic: LEDGER, body: 'not json at all' },
    ];
    const mirror = fakeMirror(fixtures);
    const healthy = mirror.fetch;
    mirror.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
      if (String(input).includes('sequencenumber=gt:10')) return new Response('slow down', { status: 429 });
      return healthy(input, init);
    }) as typeof fetch;
    const ctx = ctxFor(db, mirror);
    await expect(syncOnce(ctx)).rejects.toMatchObject({ status: 429 });
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [LEDGER])).rows[0]?.last_seq ?? '0').toBe('0');
    expect(warn).not.toHaveBeenCalled();

    mirror.fetch = healthy;
    await syncOnce(ctx);
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [LEDGER])).rows[0]?.last_seq).toBe('11');
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0]?.[0])).toContain(`${LEDGER} #11`);
  });

  it.each([
    ['a repeated sequence', [1, 1]],
    ['a gap from the start', [2]],
    ['a gap inside the page', [1, 3]],
  ])('a Mirror page with %s is refused and the cursor does not move', async (_label, seqs) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const mirror = fakeMirror([{ topic: LEDGER, body: LEDGER_ENTRY }]);
    mirror.fetch = (async () =>
      Response.json({
        messages: seqs.map((n) => ({ sequence_number: n, consensus_timestamp: '1764929001.000000000', message: Buffer.from(JSON.stringify(LEDGER_ENTRY)).toString('base64') })),
        links: { next: null },
      })) as typeof fetch;
    await expect(syncOnce(ctxFor(db, mirror))).rejects.toThrow('not contiguous');
    expect((await db.pool.query('select count(*)::int as n from cursor where last_seq > 0')).rows[0].n).toBe(0);
  });

  it('a gap after the cursor is refused and the cursor stays at the last contiguous message', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const message = Buffer.from(JSON.stringify(LEDGER_ENTRY)).toString('base64');
    const mirror = fakeMirror([{ topic: LEDGER, body: LEDGER_ENTRY }]);
    mirror.fetch = (async (input: string | URL | Request) => {
      const after = Number(new URL(String(input)).searchParams.get('sequencenumber')?.replace('gt:', '') ?? 0);
      const seqs = after === 0 ? [1, 2] : [4, 5];
      return Response.json({
        messages: seqs.map((n) => ({ sequence_number: n, consensus_timestamp: `1764929${String(n).padStart(3, '0')}.000000000`, message })),
        links: { next: null },
      });
    }) as typeof fetch;
    await expect(syncOnce(ctxFor(db, mirror), 2)).rejects.toThrow('expected #3, got #4');
    expect((await db.pool.query('select last_seq from cursor where topic_id = $1', [LEDGER])).rows[0].last_seq).toBe('2');
  });

  it('backs off 1, 2, 4 ... seconds capped at 30, and polls every 5 seconds when healthy', () => {
    expect(nextDelay(0)).toBe(5_000);
    expect([1, 2, 3, 4, 5].map(nextDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000]);
    expect(nextDelay(6)).toBe(30_000);
    expect(nextDelay(40)).toBe(30_000);
  });
});
