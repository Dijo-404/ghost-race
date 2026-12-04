import { Router } from 'express';
import { ENTRY_WINDOW_SECONDS } from '@ghost/protocol/constants';
import { isRawHexKey, payerSigner, type Signer } from '@ghost/pay';
import { insertPick, PaymentReplayedError } from '@ghost/store/picks';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError } from '../errors.js';
import { feePayer, paymentRequirements, settle } from '../x402.js';
import { isVoid, voidError } from './pick.js';

export interface PayResult {
  settled: boolean;
  paymentTx: string | null;
}

export type Pay = (ctx: Ctx, resourceUrl: string) => Promise<PayResult>;

const TX_ID = /^0\.0\.\d+@\d+\.\d{9}$/;
const WINDOW_MS = ENTRY_WINDOW_SECONDS * 1000;

const signerFor = (ctx: Ctx): Signer =>
  payerSigner({ payer: ctx.config.PAYER_ACCOUNT_ID, key: ctx.config.PAYER_PRIVATE_KEY });

// Signs the server payer's transfer for the entry fee and settles it through the facilitator, as a player's payment is.
export function livePay(signer: (ctx: Ctx) => Signer = signerFor): Pay {
  return async (ctx, resourceUrl) => {
    const cfg = ctx.config;
    const requirements = paymentRequirements('entry', cfg, await feePayer(ctx.fetch, cfg.FACILITATOR_URL));
    const header = await signer(ctx)({ ...requirements, x402Version: 2, resource: { url: resourceUrl } });
    const settled = await settle(ctx.fetch, cfg.FACILITATOR_URL, header, requirements);
    return { settled: true, paymentTx: settled.txId };
  };
}

// shortcut: serialises demo entries within one API process, so the one-pick check and the payment cannot interleave; a second API instance needs a unique index on picks (round_id, player_account)
let queue: Promise<unknown> = Promise.resolve();
function serial<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task);
  queue = run.catch(() => undefined);
  return run;
}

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

interface Deps {
  pay: Pay;
  clock: () => Date;
}

async function enter(
  ctx: Ctx,
  deps: Deps,
  choice: 'UP' | 'DOWN',
  payer: string,
  resourceUrl: string,
): Promise<{ roundId: string; paymentTx: string }> {
  const now = deps.clock();
  const { rows } = await ctx.pool().query<{ id: string; opens_at: Date | string; void_reason: string | null }>(
    'select id, opens_at, void_reason from rounds where opens_at <= $1 order by opens_at desc limit 1',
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
  if (await isVoid(ctx.pool(), round)) throw voidError();
  const prior = await ctx.pool().query('select 1 from picks where round_id = $1 and player_account = $2 limit 1', [round.id, payer]);
  if (prior.rows.length > 0) {
    throw new ApiError(
      409,
      'ALREADY_PICKED',
      'The payer already has a demo pick in this round.',
      'Wait for the next round. No payment was taken.',
    );
  }

  let paid: PayResult;
  try {
    paid = await deps.pay(ctx, resourceUrl);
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

  const paidAt = deps.clock();
  const lateFor = secondsPastWindow(round.opens_at, paidAt);
  try {
    await insertPick(ctx.pool(), {
      round_id: round.id,
      player_account: payer,
      choice,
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
  return { roundId: round.id, paymentTx: paid.paymentTx };
}

export function demopayRouter(opts: { pay?: Pay; clock?: () => Date } = {}): Router {
  const deps: Deps = { pay: opts.pay ?? livePay(), clock: opts.clock ?? (() => new Date()) };
  const router = Router();

  router.post('/demo/pick', async (req, res, next) => {
    const ctx = ctxOf(req);
    if (!ctx.config.DEMO_PAYER_ENABLED) {
      next();
      return;
    }
    if (ctx.config.PAYER_ACCOUNT_ID === '' || ctx.config.PAYER_PRIVATE_KEY === '' || isRawHexKey(ctx.config.PAYER_PRIVATE_KEY)) {
      throw new ApiError(
        503,
        'UPSTREAM_UNAVAILABLE',
        'The demo payer is not configured.',
        'Set PAYER_ACCOUNT_ID and PAYER_PRIVATE_KEY on the API, then restart it.',
      );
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

    const choice = body.choice;
    const url = new URL(req.originalUrl, `${req.protocol}://${req.get('host')}`);
    url.search = '';
    const { roundId, paymentTx } = await serial(() => enter(ctx, deps, choice, payer, url.href));
    res.json({ pick: { id: roundId, player: payer, choice, paymentTx } });
  });

  return router;
}

export default demopayRouter();
