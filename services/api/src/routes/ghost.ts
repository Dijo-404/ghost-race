import { Router } from 'express';
import type { FortunesRow, RoundsRow } from '@ghost/store';
import { listFortunes } from '@ghost/store/fortunes';
import { listRounds } from '@ghost/store/rounds';
import { calibrationBins, computeFortuneRecord, computeRecord, type CalibrationSample, type RoundStat } from '@ghost/protocol/stats';
import { outcomeUp, sideCorrect } from '@ghost/protocol/score';
import type { Dir, VoidReason } from '@ghost/protocol/types';
import { ctxOf } from '../ctx.js';

// shortcut: local mapping, because roundStatFromRow (#5) is not in @ghost/protocol yet; move it there and delete this.
function statOf(row: RoundsRow): RoundStat | null {
  if (row.result === null) return null;
  if (row.result === 'void') return { status: 'void', reason: row.void_reason as VoidReason };
  const ghostDir = row.ghost_dir as Dir;
  return { status: 'ok', ghostDir, ghostCorrect: sideCorrect(ghostDir, row.move_bps as number), brier: Number(row.brier) };
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

const router = Router();

router.get('/ghost/stats', async (req, res) => {
  const ctx = ctxOf(req);
  const pool = ctx.pool();
  const rounds = await listRounds(pool);
  const fortunes: FortunesRow[] = await listFortunes(pool);

  const stats: RoundStat[] = [];
  const samples: CalibrationSample[] = [];
  let latest: Date | null = null;
  for (const row of rounds) {
    const stat = statOf(row);
    if (stat === null) continue;
    stats.push(stat);
    if (stat.status !== 'ok') continue;
    if (latest === null || row.closes_at > latest) latest = row.closes_at;
    if (row.ghost_pup !== null) samples.push({ pUp: Number(row.ghost_pup), outcomeUp: outcomeUp(row.move_bps as number) === 1 });
  }

  const fortune = computeFortuneRecord(
    fortunes.filter((f) => f.status !== 'void' && (f.outcome === 'hit' || f.outcome === 'miss')).map((f) => f.outcome === 'hit'),
  );
  const record = computeRecord(stats);

  res.json({
    name: ctx.config.ENS_NAME,
    ghostAccount: ctx.config.GHOST_ACCOUNT_ID,
    topics: { commits: ctx.config.TOPIC_COMMITS, rounds: ctx.config.TOPIC_ROUNDS, ledger: ctx.config.TOPIC_LEDGER },
    record: {
      ...record,
      fortuneHit: `${fortune.hit}/${fortune.n}`,
      updated: latest === null ? null : iso(latest),
    },
    calibration: samples.length === 0 ? [] : calibrationBins(samples),
    fortune: { hit: fortune.hit, n: fortune.n },
  });
});

export default router;
