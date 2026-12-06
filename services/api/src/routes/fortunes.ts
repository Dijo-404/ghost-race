import { randomBytes } from 'node:crypto';
import { Router, type Request, type RequestHandler } from 'express';
import { failPendingRefund, markRefundDone, recordPendingRefund, type FortunesRow, type PendingRefundsRow } from '@ghost/store';
import { getFortune, insertFortune, PaymentReplayedError } from '@ghost/store/fortunes';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError } from '../errors.js';
import { historicalFortune } from '../fortune-history.js';
import { fetchReveal, requestRefund, sealFortune } from '../ghostclient.js';
import { paywall } from '../paywall.js';
import { hcsRef } from '../ref.js';

const DAY_SECONDS = 86400;
const SPEED_SECONDS = 600;
const PLAYER = /^0\.0\.\d+$/;
const REFUND_ATTEMPTS = 3;
const RETRY_HINT = 'Retry in a few seconds. Check the refund in the ledger if it does not arrive.';

interface Order {
  buyer?: string;
  horizonSeconds: number;
}

interface Payment {
  id: string;
  payer: string | null;
  amountTinybar: string;
  mode: 'x402' | 'free';
}

function parseOrder(req: Request): Order {
  const body = (req.body ?? {}) as { buyer?: unknown; horizon?: unknown };
  let buyer: string | undefined;
  if (body.buyer !== undefined) {
    if (typeof body.buyer !== 'string' || !PLAYER.test(body.buyer)) {
      throw new ApiError(
        422,
        'INVALID_PLAYER',
        'The buyer must be a Hedera account ID like 0.0.123456.',
        'Send the account the fortune is for as "buyer", or leave it out.',
      );
    }
    buyer = body.buyer;
  }
  const horizon = body.horizon ?? 'day';
  if (horizon !== 'day' && horizon !== 'speed') {
    throw new ApiError(422, 'INVALID_HORIZON', 'The horizon must be day or speed.', 'Send "horizon": "day" or "speed", or leave it out.');
  }
  return { buyer, horizonSeconds: horizon === 'speed' ? SPEED_SECONDS : DAY_SECONDS };
}

function iso(d: Date): string {
  return d.toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function commitRef(ctx: Ctx, row: FortunesRow) {
  if (row.commit_seq === null || row.commit_ts === null) return null;
  return hcsRef(ctx.config.TOPIC_COMMITS, Number(row.commit_seq), row.commit_ts, ctx.config.HEDERA_NETWORK);
}

async function revealOf(ctx: Ctx, row: FortunesRow) {
  try {
    if (row.reveal_seq === null) throw new Error(`fortune ${row.id} is revealed without a reveal sequence`);
    const { message, ref } = await fetchReveal(ctx, ctx.config.TOPIC_COMMITS, Number(row.reveal_seq), row.id);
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

function outcomeOf(row: FortunesRow) {
  if (row.outcome === null) return null;
  const quote = row.close_quote as { price?: unknown } | null;
  return {
    hit: row.outcome === 'hit',
    price: typeof quote?.price === 'string' ? quote.price : null,
    closeQuote: row.close_quote,
    ref: null,
  };
}

function logRefundWrite(id: string, paymentTx: string) {
  return (err: unknown) => console.error(JSON.stringify({ event: 'refund_record_failed', fortune_id: id, payment_tx: paymentTx, error: String(err) }));
}

// Written before the ghost call so a refund that never reaches ghost is still retried by settlement.
async function recordRefund(ctx: Ctx, id: string, payment: Payment): Promise<PendingRefundsRow | null> {
  try {
    return await recordPendingRefund(ctx.pool(), {
      payment_tx: payment.id,
      payer: payment.payer,
      amount_tinybar: payment.amountTinybar,
      ref: id,
      reason: 'fortune_seal_failed',
    });
  } catch (err) {
    logRefundWrite(id, payment.id)(err);
    return null;
  }
}

async function refundPaid(ctx: Ctx, id: string, payment: Payment): Promise<boolean> {
  const stored = await recordRefund(ctx, id, payment);
  if (stored?.status === 'done') return true;
  const target = stored ?? { ref: id, payer: payment.payer, amount_tinybar: payment.amountTinybar };
  if (target.payer === null) {
    console.error(JSON.stringify({ event: 'refund_failed', fortune_id: id, payment_tx: payment.id, error: 'no payer to refund' }));
    return false;
  }
  const payer = target.payer;
  let lastError: unknown;
  for (let attempt = 1; attempt <= REFUND_ATTEMPTS; attempt++) {
    try {
      await requestRefund(ctx, {
        roundId: target.ref,
        account: payer,
        amountTinybar: target.amount_tinybar,
        reason: 'fortune_seal_failed',
      });
      if (stored) await markRefundDone(ctx.pool(), stored.id, new Date()).catch(logRefundWrite(id, payment.id));
      return true;
    } catch (err) {
      lastError = err;
    }
  }
  console.error(JSON.stringify({ event: 'refund_failed', fortune_id: id, payment_tx: payment.id, payer, error: String(lastError) }));
  if (stored) await failPendingRefund(ctx.pool(), stored.id, String(lastError), new Date()).catch(logRefundWrite(id, payment.id));
  return false;
}

async function sealFailure(ctx: Ctx, id: string, payment: Payment, cause: unknown): Promise<ApiError> {
  console.error(JSON.stringify({ event: 'fortune_failed', fortune_id: id, payment_tx: payment.id, error: String(cause) }));
  const message = 'The fortune could not be sealed on Hedera.';
  if (payment.mode === 'free') {
    return new ApiError(503, 'UPSTREAM_UNAVAILABLE', `${message} No payment was taken.`, RETRY_HINT);
  }
  if (await refundPaid(ctx, id, payment)) {
    return new ApiError(503, 'UPSTREAM_UNAVAILABLE', `${message} Your payment is being refunded.`, RETRY_HINT);
  }
  return new ApiError(
    503,
    'UPSTREAM_UNAVAILABLE',
    `${message} The automatic refund did not go through. Keep payment ${payment.id} and contact support.`,
    'Contact support with the payment transaction ID.',
  );
}

export function fortuneRouter(fortunePaywall: RequestHandler): Router {
  const router = Router();

  router.post(
    '/fortunes',
    (req, res, next) => {
      res.locals.order = parseOrder(req);
      next();
    },
    fortunePaywall,
    async (req, res) => {
      const ctx = ctxOf(req);
      const { buyer, horizonSeconds } = res.locals.order as Order;
      const payment = res.locals.payment as Payment;
      const id = `f-${randomBytes(4).toString('hex')}`;

      let sealed;
      try {
        sealed = await sealFortune(ctx, { id, buyer, paymentTx: payment.id, horizonSeconds });
      } catch (err) {
        throw await sealFailure(ctx, id, payment, err);
      }

      try {
        await insertFortune(ctx.pool(), {
          id,
          buyer_account: buyer ?? null,
          payment_tx: payment.id,
          commit_seq: String(sealed.sequence),
          commit_ts: sealed.consensusTimestamp,
          deadline: new Date(sealed.deadline),
        });
      } catch (err) {
        if (err instanceof PaymentReplayedError) {
          throw new ApiError(409, 'PAYMENT_REPLAYED', 'This payment was already used.', 'Send a new payment for each request.');
        }
        throw await sealFailure(ctx, id, payment, err);
      }

      res.json({
        id,
        commit: hcsRef(ctx.config.TOPIC_COMMITS, sealed.sequence, sealed.consensusTimestamp, ctx.config.HEDERA_NETWORK),
        deadline: sealed.deadline,
        feeTinybar: ctx.config.FORTUNE_FEE_TINYBAR,
      });
    },
  );

  router.get('/fortunes/:id', async (req, res) => {
    const ctx = ctxOf(req);
    const id = String(req.params.id);
    const row = await getFortune(ctx.pool(), id);
    if (!row) {
      const recovered = await historicalFortune(ctx, id);
      if (recovered) {
        res.json(recovered);
        return;
      }
      throw new ApiError(404, 'FORTUNE_NOT_FOUND', `No fortune ${id} exists.`, 'Check the link you were given, or buy a new fortune.');
    }
    const base = {
      id: row.id,
      state: row.status,
      deadline: row.deadline ? iso(row.deadline) : null,
      commit: commitRef(ctx, row),
    };
    if (row.status !== 'revealed') {
      res.json({ ...base, reveal: null, outcome: null });
      return;
    }
    res.json({ ...base, reveal: await revealOf(ctx, row), outcome: outcomeOf(row) });
  });

  return router;
}

export default fortuneRouter(paywall('fortune'));
