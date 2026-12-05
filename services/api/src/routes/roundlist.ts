import { Router } from 'express';
import { isFlat, sideCorrect } from '@ghost/protocol/score';
import type { Dir } from '@ghost/protocol/types';
import { listRounds } from '@ghost/store/rounds';
import type { RoundsRow } from '@ghost/store';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError, type ErrorCode } from '../errors.js';
import { hcsRef } from '../ref.js';
import { roundState } from './rounds.js';

const DEFAULT_LIMIT = 12;
const MAX_LIMIT = 50;

function limitOf(raw: unknown): number {
  if (raw === undefined) return DEFAULT_LIMIT;
  const n = typeof raw === 'string' && /^\d+$/.test(raw) ? Number(raw) : 0;
  if (n < 1 || n > MAX_LIMIT) {
    // shortcut: INVALID_LIMIT is missing from ERROR_CODES in errors.ts (not owned here), drop the cast once added
    throw new ApiError(
      400,
      'INVALID_LIMIT' as ErrorCode,
      `The limit must be a whole number from 1 to ${MAX_LIMIT}.`,
      `Send limit between 1 and ${MAX_LIMIT}, or leave it out for ${DEFAULT_LIMIT}.`,
    );
  }
  return n;
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function summaryOf(ctx: Ctx, row: RoundsRow, now: Date) {
  const { config } = ctx;
  const commit =
    row.commit_seq === null || row.commit_ts === null
      ? null
      : hcsRef(config.TOPIC_COMMITS, Number(row.commit_seq), row.commit_ts, config.HEDERA_NETWORK);
  const resultRef =
    row.result_seq === null || row.result_ts === null
      ? null
      : hcsRef(config.TOPIC_ROUNDS, Number(row.result_seq), row.result_ts, config.HEDERA_NETWORK);
  let result: { status: string; moveBps: number | null; flat: boolean | null; ghostCorrect: boolean | null } | null = null;
  if (row.void_reason !== null) {
    result = { status: 'void', moveBps: null, flat: null, ghostCorrect: null };
  } else if (row.result !== null) {
    const move = row.move_bps as number;
    result = {
      status: 'ok',
      moveBps: move,
      flat: isFlat(move),
      ghostCorrect: sideCorrect(row.ghost_dir as Dir, move),
    };
  }
  return {
    id: row.id,
    state: roundState(row, now),
    opensAt: iso(row.opens_at),
    closesAt: iso(row.closes_at),
    commit,
    ghostDir: row.ghost_dir,
    result,
    resultRef,
  };
}

const router = Router();

router.get('/rounds', async (req, res) => {
  const ctx = ctxOf(req);
  const limit = limitOf(req.query.limit);
  const now = new Date();
  const rows = await listRounds(ctx.pool(), { limit });
  res.json(rows.map((row) => summaryOf(ctx, row, now)));
});

export default router;
