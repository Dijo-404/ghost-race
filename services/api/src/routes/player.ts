import { Router } from 'express';
import { listPlayerPicks, playerPickTotals } from '@ghost/store/picks';
import { ctxOf } from '../ctx.js';
import { ApiError } from '../errors.js';
import { hcsRef } from '../ref.js';

const ACCOUNT = /^0\.0\.\d{1,10}$/;
const LIMIT = 100;

const router = Router();

router.get('/players/:account', async (req, res) => {
  const ctx = ctxOf(req);
  const account = String(req.params.account);
  if (!ACCOUNT.test(account)) {
    throw new ApiError(
      400,
      'INVALID_PLAYER',
      `${account} is not a Hedera account ID.`,
      'Use the form 0.0.N, for example 0.0.123456.',
    );
  }
  const pool = ctx.pool();
  const rows = await listPlayerPicks(pool, account, LIMIT);
  const totals = await playerPickTotals(pool, account);
  res.json({
    account,
    picks: rows.map((p) => ({
      roundId: p.round_id,
      choice: p.choice,
      outcome: p.outcome,
      paymentTx: p.payment_tx,
      refundTx: p.refund_tx,
      paidAt: p.paid_at,
      ref:
        p.hcs_seq === null || p.hcs_ts === null
          ? null
          : hcsRef(ctx.config.TOPIC_ROUNDS, Number(p.hcs_seq), p.hcs_ts, ctx.config.HEDERA_NETWORK),
    })),
    totals: {
      picks: totals.picks,
      wins: totals.wins,
      losses: totals.losses,
      refundedTinybar: (BigInt(totals.refunds) * BigInt(ctx.config.ENTRY_FEE_TINYBAR)).toString(),
      paidTinybar: totals.paid_tinybar,
    },
  });
});

export default router;
