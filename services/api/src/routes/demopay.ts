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

// shortcut: in-process lock, one API instance only; use a pg advisory lock per round when the API runs on several instances
const roundLocks = new Map<string, Promise<unknown>>();

function oneAtATime<T>(key: string, task: () => Promise<T>): Promise<T> {
  const run = (roundLocks.get(key) ?? Promise.resolve()).then(task);
  const tail = run.catch(() => {});
  roundLocks.set(key, tail);
  void tail.then(() => {
    if (roundLocks.get(key) === tail) roundLocks.delete(key);
  });
  return run;
}

function secondsPastWindow(opensAt: Date | string, now: Date): number | null {
  const elapsed = now.getTime() - new Date(opensAt).getTime();
  return elapsed >= WINDOW_MS ? Math.ceil((elapsed - WINDOW_MS) / 1000) : null;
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

    const pick = await oneAtATime(round.id, async () => {
      const dup = await ctx.pool().query('select 1 from picks where round_id = $1 and player_account = $2 limit 1', [round.id, payer]);
      if (dup.rows.length > 0) {
        throw new ApiError(
          409,
          'ENTRY_CLOSED',
          `The demo payer already has a pick in round ${round.id}.`,
          'Wait for the next round.',
        );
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

      const paidAt = clock();
      const lateFor = secondsPastWindow(round.opens_at, paidAt);
      try {
        await insertPick(ctx.pool(), {
          round_id: round.id,
          player_account: payer,
          choice: body.choice as 'UP' | 'DOWN',
          payment_tx: paid.paymentTx,
          paid_at: paidAt.toISOString(),
        });
      } catch (err) {
        if (err instanceof PaymentReplayedError || (err as { code?: unknown } | null)?.code === '23505') {
          throw new ApiError(409, 'PAYMENT_REPLAYED', 'This payment was already used.', 'Send a new payment for each request.');
        }
        throw err;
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
      return { id: round.id, player: payer, choice: body.choice, paymentTx: paid.paymentTx };
    });

    res.json({ pick });
  });

  return router;
}

export default demopayRouter();
