import { Router, type RequestHandler } from 'express';
import { ENTRY_WINDOW_SECONDS } from '@ghost/protocol/constants';
import type { Pool } from 'pg';
import { getKv, setKv } from '@ghost/store/kv';
import { insertPick, PaymentReplayedError, type NewPick } from '@ghost/store/picks';
import { getRound } from '@ghost/store/rounds';
import type { RoundsRow } from '@ghost/store';
import { ctxOf } from '../ctx.js';
import { ApiError } from '../errors.js';
import { paywall } from '../paywall.js';

const WINDOW_MS = ENTRY_WINDOW_SECONDS * 1000;
const PLAYER = /^0\.0\.\d+$/;

type Clock = () => Date;

// Settlement sets refund-needed as soon as it voids a round, before the indexer mirrors the result.
export async function isVoid(pool: Pool, round: { id: string; void_reason: string | null }): Promise<boolean> {
  return Boolean(round.void_reason) || (await getKv(pool, `refund-needed:${round.id}`)) !== null;
}

export function voidError(): ApiError {
  return new ApiError(
    409,
    'ENTRY_CLOSED',
    'The round is void, so it takes no entries.',
    'No payment was taken. The round is refunded. Wait for the next round.',
  );
}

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

async function hasPick(pool: Pool, roundId: string, account: string): Promise<boolean> {
  const { rows } = await pool.query('select 1 from picks where round_id = $1 and player_account = $2 limit 1', [roundId, account]);
  return rows.length > 0;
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
      if (await isVoid(ctx.pool(), round)) throw voidError();
      if (await hasPick(ctx.pool(), round.id, body.player)) {
        throw new ApiError(409, 'ALREADY_PICKED', 'You already picked in this round.', 'No payment was taken. Wait for the next round.');
      }
      res.locals.round = round;
      res.locals.pick = { choice: body.choice, player: body.player };
      next();
    },
    entryPaywall,
    async (req, res) => {
      const ctx = ctxOf(req);
      const round = res.locals.round as RoundsRow;
      const { choice, player } = res.locals.pick as { choice: 'UP' | 'DOWN'; player: string };
      const payment = res.locals.payment as { id: string; payer: string | null; mode: string };
      // With x402 the body player is never used: a settled payment with no valid payer cannot be attributed.
      const account = payment.mode === 'x402' ? payment.payer : player;
      const now = clock();
      const late = windowError(round.opens_at, now);
      if (!account || !PLAYER.test(account)) {
        console.error(JSON.stringify({ event: 'paid_unattributed', round_id: round.id, payment_tx: payment.id, payer: payment.payer }));
        await setKv(ctx.pool(), `paid-unattributed:${payment.id}`, { round_id: round.id, payer: payment.payer });
        throw new ApiError(
          500,
          'INTERNAL',
          'The payment settled but its paying account is unknown, so the pick was not saved.',
          'Do not retry: the payment settled. An operator refunds it from the paid_unattributed log entry.',
        );
      }
      const pick = { round_id: round.id, player_account: account, choice, payment_tx: payment.id, paid_at: now.toISOString() };

      // Two requests can pass the pre-payment check together; the second is a paid duplicate. Only a late one is recorded, as the late path does, so settlement refunds it.
      if (await hasPick(ctx.pool(), round.id, account)) {
        console.error(JSON.stringify({ event: 'paid_duplicate', round_id: round.id, payment_tx: payment.id, payer: account, recorded: Boolean(late) }));
        if (!late) {
          throw new ApiError(
            409,
            'ALREADY_PICKED',
            'You already picked in this round.',
            'The payment settled, so a refund is requested. Do not retry: an operator refunds it from the paid_duplicate log entry.',
          );
        }
      }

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
    console.error(JSON.stringify({ event: 'paid_unrecorded', round_id: pick.round_id, payment_tx: pick.payment_tx, payer: pick.player_account }));
    throw new ApiError(
      500,
      'INTERNAL',
      'The payment settled but the pick was not saved.',
      'Do not retry: the payment settled. An operator must match the paid_unrecorded log entry.',
    );
  }
}

export default pickRouter(paywall('entry'));
