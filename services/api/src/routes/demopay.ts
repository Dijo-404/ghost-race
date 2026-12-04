import { Router } from 'express';
import { insertPick, PaymentReplayedError } from '@ghost/store/picks';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError } from '../errors.js';

export interface PayResult {
  settled: boolean;
  paymentTx: string | null;
}

export type Pay = (ctx: Ctx, amountTinybar: string, payer: string) => Promise<PayResult>;

const TX_ID = /^0\.0\.\d+@\d+\.\d{9}$/;

// shortcut: payEntry from #31 is not in x402.ts yet, so the demo route refuses to pay until it is wired
const unwired: Pay = async () => {
  throw new Error('payEntry is not wired: #31 has not landed');
};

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
    const windowMs = ctx.config.ENTRY_WINDOW_SECONDS * 1000;
    const elapsed = now.getTime() - new Date(round.opens_at).getTime();
    if (elapsed >= windowMs) {
      const s = Math.ceil((elapsed - windowMs) / 1000);
      throw new ApiError(409, 'ENTRY_CLOSED', `The entry window closed ${s} s ago.`, 'Wait for the next round.');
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
      throw new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'The payment facilitator returned no valid transaction.', 'Retry in a few seconds.');
    }

    try {
      await insertPick(ctx.pool(), {
        round_id: round.id,
        player_account: payer,
        choice: body.choice,
        payment_tx: paid.paymentTx,
        paid_at: now.toISOString(),
      });
    } catch (err) {
      if (err instanceof PaymentReplayedError || (err as { code?: unknown } | null)?.code === '23505') {
        throw new ApiError(409, 'PAYMENT_REPLAYED', 'This payment was already used.', 'Send a new payment for each request.');
      }
      throw err;
    }

    res.json({ pick: { id: round.id, player: payer, choice: body.choice, paymentTx: paid.paymentTx } });
  });

  return router;
}

export default demopayRouter();
