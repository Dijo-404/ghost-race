import { Router } from 'express';
import { ENTRY_WINDOW_SECONDS } from '@ghost/protocol/constants';
import { insertPick, PaymentReplayedError } from '@ghost/store/picks';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError } from '../errors.js';

export interface PayResult {
  settled: boolean;
  paymentTx: string | null;
}

export type Pay = (ctx: Ctx, amountTinybar: string, payer: string) => Promise<PayResult>;

const TX_ID = /^0\.0\.\d+@\d+\.\d{9}$/;
const WINDOW_MS = ENTRY_WINDOW_SECONDS * 1000;

// shortcut: payEntry from #31 is not in x402.ts yet, so the demo route refuses to pay until it is wired
const unwired: Pay = async () => {
  throw new Error('payEntry is not wired: #31 has not landed');
};

function secondsPastWindow(opensAt: Date | string, now: Date): number | null {
  const elapsed = now.getTime() - new Date(opensAt).getTime();
  return elapsed >= WINDOW_MS ? Math.ceil((elapsed - WINDOW_MS) / 1000) : null;
}

// The payer is charged once paid() settles, so the log line is the only record when the pick cannot be saved.
function paidUnrecorded(fields: Record<string, unknown>): ApiError {
  console.error(JSON.stringify({ event: 'demo_paid_unrecorded', ...fields }));
  return new ApiError(
    500,
    'INTERNAL',
    'The payment settled but the pick was not saved.',
    'Do not retry: the payer was charged. The operator must match the demo_paid_unrecorded log entry.',
  );
}

export function demopayRouter(opts: { pay?: Pay; clock?: () => Date } = {}): Router {
  const pay = opts.pay ?? unwired;
  const clock = opts.clock ?? (() => new Date());
  const router = Router();

  router.post('/demo/pick', async (req, res, next) => {
    const ctx = ctxOf(req);
    if (!ctx.config.DEMO_PAYER_ENABLED) {
      next();
      return;
    }

    const body = (req.body ?? {}) as { choice?: unknown; player?: unknown };
    if (body.choice !== 'UP' && body.choice !== 'DOWN') {
      throw new ApiError(422, 'INVALID_CHOICE', 'The choice must be UP or DOWN.', 'Send "choice": "UP" or "DOWN".');
    }
    const payer = ctx.config.PAYER_ACCOUNT_ID;
    if (body.player !== undefined && body.player !== payer) {
      throw new ApiError(
        422,
        'INVALID_PLAYER',
        `The player must be the demo payer ${payer} or left out.`,
        'Leave "player" out: the demo entry is always recorded for the payer.',
      );
    }

    const now = clock();
    const { rows } = await ctx.pool().query<{ id: string; opens_at: Date | string }>(
      'select id, opens_at from rounds where opens_at <= $1 order by opens_at desc limit 1',
      [now],
    );
    const round = rows[0];
    if (!round) {
      throw new ApiError(404, 'ROUND_NOT_FOUND', 'No round is open for entry.', 'Wait for the round to be scheduled.');
    }
    const closedFor = secondsPastWindow(round.opens_at, now);
    if (closedFor !== null) {
      throw new ApiError(409, 'ENTRY_CLOSED', `The entry window closed ${closedFor} s ago.`, 'Wait for the next round.');
    }

    let paid: PayResult;
    try {
      paid = await pay(ctx, ctx.config.ENTRY_FEE_TINYBAR, payer);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      console.error(JSON.stringify({ event: 'demo_pay_failed', error: err instanceof Error ? err.message : String(err) }));
      throw new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'The payment facilitator did not answer.', 'Retry in a few seconds.');
    }
    if (!paid.settled) {
      throw new ApiError(402, 'PAYMENT_NOT_SETTLED', 'The facilitator did not settle this payment.', 'Retry the demo entry.');
    }
    if (!paid.paymentTx || !TX_ID.test(paid.paymentTx)) {
      throw paidUnrecorded({ reason: 'invalid_tx', round_id: round.id, payer, payment_tx: paid.paymentTx });
    }

    const paidAt = clock();
    const lateFor = secondsPastWindow(round.opens_at, paidAt);
    try {
      await insertPick(ctx.pool(), {
        round_id: round.id,
        player_account: payer,
        choice: body.choice,
        payment_tx: paid.paymentTx,
        paid_at: paidAt.toISOString(),
      });
    } catch (err) {
      if (err instanceof PaymentReplayedError || (err as { code?: unknown } | null)?.code === '23505') {
        throw new ApiError(409, 'PAYMENT_REPLAYED', 'This payment was already used.', 'Send a new payment for each request.');
      }
      throw paidUnrecorded({
        reason: 'insert_failed',
        round_id: round.id,
        payer,
        payment_tx: paid.paymentTx,
        error: err instanceof Error ? err.message : String(err),
      });
    }
    if (lateFor !== null) {
      console.error(JSON.stringify({ event: 'late_payment', round_id: round.id, payment_tx: paid.paymentTx, payer }));
      throw new ApiError(
        409,
        'ENTRY_CLOSED',
        `The entry window closed ${lateFor} s ago.`,
        'Payment received after the window closed. A refund is requested.',
      );
    }

    res.json({ pick: { id: round.id, player: payer, choice: body.choice, paymentTx: paid.paymentTx } });
  });

  return router;
}

export default demopayRouter();
