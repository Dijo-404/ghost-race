import { Router } from 'express';
import { ENTRY_WINDOW_SECONDS, ROUND_SECONDS } from '@ghost/protocol/constants';
import { isFlat, sideCorrect } from '@ghost/protocol/score';
import type { Dir } from '@ghost/protocol/types';
import { getRound } from '@ghost/store/rounds';
import { listPicksForRound } from '@ghost/store/picks';
import type { RoundsRow } from '@ghost/store';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError } from '../errors.js';
import { fetchReveal, hcsRef } from '../ref.js';

export type RoundState = 'sealed' | 'entry' | 'racing' | 'closed' | 'revealed' | 'void';

export function roundState(
  row: Pick<RoundsRow, 'opens_at' | 'closes_at' | 'void_reason' | 'reveal_seq'>,
  now: Date,
): RoundState {
  if (row.void_reason !== null) return 'void';
  if (row.reveal_seq !== null) return 'revealed';
  const t = now.getTime();
  if (t >= row.closes_at.getTime()) return 'closed';
  if (t >= row.opens_at.getTime() + ENTRY_WINDOW_SECONDS * 1000) return 'racing';
  if (t >= row.opens_at.getTime()) return 'entry';
  return 'sealed';
}

const ROUND_ID = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:(\d{2}))Z$/;
const ROUND_MS = ROUND_SECONDS * 1000;

function parseRoundId(id: string): Date | null {
  const m = ROUND_ID.exec(id);
  if (!m || Number(m[2]) % 5 !== 0) return null;
  const opens = new Date(`${m[1]}:00Z`);
  return Number.isNaN(opens.getTime()) || opens.toISOString().slice(0, 16) !== m[1] ? null : opens;
}

function roundIdOf(opens: Date): string {
  return `r-${opens.toISOString().slice(0, 16)}Z`;
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function alignedOpen(now: Date): Date {
  return new Date(Math.floor(now.getTime() / ROUND_MS) * ROUND_MS);
}

function blankRow(opens: Date): RoundsRow {
  return {
    id: roundIdOf(opens),
    opens_at: opens,
    closes_at: new Date(opens.getTime() + ROUND_MS),
    status: 'sealed',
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
  };
}

function commitRef(ctx: Ctx, row: RoundsRow) {
  if (row.commit_seq === null || row.commit_ts === null) return null;
  return hcsRef(ctx.config.TOPIC_COMMITS, Number(row.commit_seq), row.commit_ts, ctx.config.HEDERA_NETWORK);
}

function resultOf(ctx: Ctx, row: RoundsRow) {
  if (row.void_reason !== null) return { status: 'void', reason: row.void_reason };
  if (row.result === null) return null;
  const move = row.move_bps as number;
  const dir = row.ghost_dir as Dir;
  return {
    status: 'ok',
    moveBps: move,
    flat: isFlat(move),
    ghostDir: dir,
    ghostCorrect: sideCorrect(dir, move),
    brier: Number(Number(row.brier).toFixed(4)),
    ref: hcsRef(ctx.config.TOPIC_ROUNDS, Number(row.result_seq), row.result_ts as string, ctx.config.HEDERA_NETWORK),
  };
}

const router = Router();

router.get('/rounds/current', async (req, res) => {
  const ctx = ctxOf(req);
  const now = new Date();
  const pool = ctx.pool();
  const open = await pool.query<RoundsRow>(
    'select * from rounds where opens_at <= $1 and closes_at > $1 order by opens_at desc limit 1',
    [now],
  );
  let stored = open.rows[0];
  if (!stored) {
    const next = await pool.query<RoundsRow>('select * from rounds where opens_at > $1 order by opens_at asc limit 1', [now]);
    stored = next.rows[0];
  }
  const row = stored ?? blankRow(alignedOpen(now));
  res.json({
    id: row.id,
    state: stored ? roundState(row, now) : 'sealed',
    opensAt: iso(row.opens_at),
    entryClosesAt: iso(new Date(row.opens_at.getTime() + ENTRY_WINDOW_SECONDS * 1000)),
    closesAt: iso(row.closes_at),
    entryFeeTinybar: ctx.config.ENTRY_FEE_TINYBAR,
    commit: commitRef(ctx, row),
    openQuote: row.open_quote,
    serverTime: iso(now),
  });
});

router.get('/rounds/:id', async (req, res) => {
  const ctx = ctxOf(req);
  const id = String(req.params.id);
  const opens = parseRoundId(id);
  const row = opens ? await getRound(ctx.pool(), id) : null;
  if (!row) {
    throw new ApiError(
      404,
      'ROUND_NOT_FOUND',
      `No round ${id} exists.`,
      'Check the ID with GET /api/rounds/current, or wait for the round to be scheduled.',
    );
  }
  const now = new Date();
  const picks = await listPicksForRound(ctx.pool(), id);
  res.json({
    id: row.id,
    state: roundState(row, now),
    opensAt: iso(row.opens_at),
    closesAt: iso(row.closes_at),
    commit: commitRef(ctx, row),
    openQuote: row.open_quote,
    closeQuote: row.close_quote,
    picks: picks.map((p) => ({
      player: p.player_account,
      choice: p.choice,
      paymentTx: p.payment_tx,
      outcome: p.outcome,
      refundTx: p.refund_tx,
      ref:
        p.hcs_seq === null || p.hcs_ts === null
          ? null
          : hcsRef(ctx.config.TOPIC_ROUNDS, Number(p.hcs_seq), p.hcs_ts, ctx.config.HEDERA_NETWORK),
    })),
    reveal: await revealOf(ctx, row),
    result: resultOf(ctx, row),
    swap: { tx: row.swap_tx, error: row.swap_error },
  });
});

async function revealOf(ctx: Ctx, row: RoundsRow) {
  if (row.reveal_seq === null) return null;
  try {
    const { message, ref } = await fetchReveal(
      { mirrorUrl: ctx.config.MIRROR_NODE_URL, fetch: ctx.fetch, network: ctx.config.HEDERA_NETWORK },
      ctx.config.TOPIC_COMMITS,
      Number(row.reveal_seq),
      row.id,
    );
    return { plan: message.plan, salt: message.salt, ref };
  } catch {
    throw new ApiError(
      503,
      'UPSTREAM_UNAVAILABLE',
      `The reveal for ${row.id} could not be read from the Mirror Node.`,
      'Retry in a few seconds. The Mirror Node may be down.',
    );
  }
}

export default router;
