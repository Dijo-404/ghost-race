import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { ctxOf } from './ctx.js';
import { ApiError } from './errors.js';
import { paymentRequirements, parseX402Enabled, settle, type Kind } from './x402.js';

// shortcut: in-process and unbounded, lost on restart; move to a unique constraint on the payment tx when #32 and #33 land
const settledTx = new Set<string>();

export function paywall(kind: Kind): RequestHandler {
  const x402 = parseX402Enabled(process.env);

  return async (req, res, next) => {
    if (!x402) {
      const body = req.body ?? {};
      res.locals.payment = {
        id: 'free-' + randomUUID(),
        payer: body.player ?? body.buyer ?? null,
        amountTinybar: '0',
        mode: 'free',
      };
      next();
      return;
    }

    const ctx = ctxOf(req);
    const url = new URL(req.originalUrl, `${req.protocol}://${req.get('host')}`);
    url.search = '';
    const requirements = paymentRequirements(kind, ctx.config, url.href);
    const header = req.get('X-PAYMENT');
    if (!header) {
      res.status(402).json({
        x402Version: 1,
        error: 'payment required',
        accepts: [requirements],
      });
      return;
    }

    let paid;
    try {
      paid = await settle(ctx.fetch, ctx.config.FACILITATOR_URL, header, requirements);
    } catch (err) {
      if (!(err instanceof ApiError)) {
        next(err);
        return;
      }
      res.status(err.status).json({
        error: { code: err.code, message: err.message, hint: err.hint },
      });
      return;
    }

    if (settledTx.has(paid.txId)) {
      res.status(409).json({
        error: {
          code: 'PAYMENT_REPLAYED',
          message: 'This payment was already used.',
          hint: 'Send a new payment for each request.',
        },
      });
      return;
    }
    settledTx.add(paid.txId);

    res.locals.payment = {
      id: paid.txId,
      payer: paid.payer,
      amountTinybar: paid.amountTinybar,
      mode: 'x402',
    };
    res.set(
      'X-PAYMENT-RESPONSE',
      Buffer.from(
        JSON.stringify({
          success: true,
          transaction: paid.txId,
          network: requirements.network,
          payer: paid.payer,
        }),
      ).toString('base64'),
    );
    next();
  };
}
