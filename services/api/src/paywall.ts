import { randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import { ctxOf } from './ctx.js';
import { ApiError } from './errors.js';
import { encodeHeader, feePayer, NETWORK, paymentRequirements, parseX402Enabled, settle, type Kind } from './x402.js';

// shortcut: in-process and unbounded, lost on restart; move to a unique constraint on the payment tx when #32 and #33 land
const settledTx = new Set<string>();

export function paywall(kind: Kind): RequestHandler {
  const x402 = parseX402Enabled(process.env);
  // shortcut: the fee payer is read once per process from the facilitator, a fee payer change needs a restart
  let fee: string | undefined;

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
    const header = req.get('PAYMENT-SIGNATURE');

    let paid;
    try {
      fee ??= await feePayer(ctx.fetch, ctx.config.FACILITATOR_URL);
      const requirements = paymentRequirements(kind, ctx.config, fee);
      if (!header) {
        const body = {
          x402Version: 2,
          error: 'payment required',
          resource: { url: url.href },
          accepts: [requirements],
        };
        res.status(402).set('PAYMENT-REQUIRED', encodeHeader(body)).json(body);
        return;
      }
      paid = await settle(ctx.fetch, ctx.config.FACILITATOR_URL, header, requirements);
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

    res.locals.payment = {
      id: paid.txId,
      payer: paid.payer,
      amountTinybar: paid.amountTinybar,
      mode: 'x402',
    };
    res.set(
      'PAYMENT-RESPONSE',
      encodeHeader({
        success: true,
        transaction: paid.txId,
        network: NETWORK,
        payer: paid.payer,
      }),
    );
    next();
  };
}
