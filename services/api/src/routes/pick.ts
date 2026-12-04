import { Router, type RequestHandler } from 'express';
import { ENTRY_WINDOW_SECONDS } from '@ghost/protocol/constants';
import type { Pool } from 'pg';
import { insertPick, PaymentReplayedError, type NewPick } from '@ghost/store/picks';
import { getRound } from '@ghost/store/rounds';
import type { RoundsRow } from '@ghost/store';
import { ctxOf } from '../ctx.js';
import { ApiError } from '../errors.js';
import { paywall } from '../paywall.js';

const WINDOW_MS = ENTRY_WINDOW_SECONDS * 1000;
const PLAYER = /^0\.0\.\d+$/;

type Clock = () => Date;

function windowError(opens: Date, now: Date): ApiError | null {
  const t = now.getTime() - opens.getTime();
  if (t >= 0 && t < WINDOW_MS) return null;
  if (t < 0) {
    const s = Math.ceil(-t / 1000);
    return new ApiError(409, 'ENTRY_CLOSED', `The entry window opens in ${s} s.`, 'Wait for the round to open, then pick again.');
  }
  const s = Math.ceil((t - WINDOW_MS) / 1000);
  return new ApiError(409, 'ENTRY_CLOSED', `The entry window closed ${s} s ago.`, 'Wait for the next round.');
}

export function pickRouter(entryPaywall: RequestHandler, opts: { clock?: Clock } = {}): Router {
  const clock = opts.clock ?? (() => new Date());
  const router = Router();

  router.post(
    '/rounds/:id/pick',
    async (req, res, next) => {
      const ctx = ctxOf(req);
      const id = String(req.params.id);
      const round = await getRound(ctx.pool(), id);
      if (!round) {
        throw new ApiError(
          404,
          'ROUND_NOT_FOUND',
          `No round ${id} exists.`,
          'Check the ID with GET /api/rounds/current, or wait for the round to be scheduled.',
        );
      }
      const body = (req.body ?? {}) as { choice?: unknown; player?: unknown };
      if (body.choice !== 'UP' && body.choice !== 'DOWN') {
        throw new ApiError(422, 'INVALID_CHOICE', 'The choice must be UP or DOWN.', 'Send "choice": "UP" or "DOWN".');
      }
      if (typeof body.player !== 'string' || !PLAYER.test(body.player)) {
        throw new ApiError(
          422,
          'INVALID_PLAYER',
          'The player must be a Hedera account ID like 0.0.123456.',
          'Send the paying account as "player".',
        );
      }
      const closed = windowError(round.opens_at, clock());
      if (closed) throw closed;
      res.locals.round = round;
      res.locals.pick = { choice: body.choice, player: body.player };
      next();
    },
    entryPaywall,
    async (req, res) => {
      const ctx = ctxOf(req);
      const round = res.locals.round as RoundsRow;
      const { choice, player } = res.locals.pick as { choice: 'UP' | 'DOWN'; player: string };
      const payment = res.locals.payment as { id: string; payer: string | null };
      // The facilitator's payer is the account that paid; the body value is only a fallback when it is missing.
      const account = payment.payer ?? player;
      const now = clock();
      const late = windowError(round.opens_at, now);
      const pick = { round_id: round.id, player_account: account, choice, payment_tx: payment.id, paid_at: now.toISOString() };

      if (late) {
        console.error(JSON.stringify({ event: 'late_payment', round_id: round.id, payment_tx: payment.id, payer: payment.payer }));
        await save(ctx.pool(), pick);
        throw new ApiError(409, 'ENTRY_CLOSED', late.message, 'Payment received after the window closed. A refund is requested.');
      }

      await save(ctx.pool(), pick);
      res.json({ pick: { id: round.id, player: account, choice, paymentTx: payment.id } });
    },
  );

  return router;
}

async function save(pool: Pool, pick: NewPick): Promise<void> {
  try {
    await insertPick(pool, pick);
  } catch (err) {
    if (err instanceof PaymentReplayedError) {
      throw new ApiError(409, 'PAYMENT_REPLAYED', 'This payment was already used.', 'Send a new payment for each request.');
    }
    throw err;
  }
}

export default pickRouter(paywall('entry'));
