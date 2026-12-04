import { Router } from 'express';
import { z } from 'zod';
import { ctxOf, type Ctx } from '../ctx.js';
import { ApiError } from '../errors.js';

const minutes = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(1).max(240));

const upstream = z.object({
  pair: z.string(),
  samples: z.array(z.object({ ts: z.string(), price: z.string(), quoteId: z.string() })),
});

const CACHE_MS = 5000;
const cache = new Map<number, { at: number; body: unknown }>();

function unavailable(): ApiError {
  return new ApiError(
    503,
    'UPSTREAM_UNAVAILABLE',
    'The price history could not be read from settlement.',
    'Retry in a few seconds. The settlement service may be down.',
  );
}

async function fetchPrices(ctx: Ctx, n: number) {
  let res: Response;
  try {
    res = await ctx.fetch(`${ctx.config.SETTLEMENT_URL}/internal/prices?minutes=${n}`, {
      headers: { 'x-internal-token': ctx.config.INTERNAL_TOKEN },
      redirect: 'manual',
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    throw unavailable();
  }
  if (!res.ok) throw unavailable();
  const parsed = upstream.safeParse(await res.json().catch(() => null));
  if (!parsed.success) throw unavailable();
  return {
    pair: parsed.data.pair,
    samples: parsed.data.samples.map(({ ts, price }) => ({ ts, price })),
  };
}

const router = Router();

router.get('/prices', async (req, res) => {
  const parsed = minutes.safeParse(req.query.minutes ?? '60');
  if (!parsed.success) {
    throw new ApiError(
      422,
      'INVALID_CHOICE',
      'minutes must be a whole number from 1 to 240.',
      'Pass minutes=1 to minutes=240, or leave it out for 60.',
    );
  }
  const n = parsed.data;
  const hit = cache.get(n);
  if (hit && Date.now() - hit.at < CACHE_MS) {
    res.json(hit.body);
    return;
  }
  const body = await fetchPrices(ctxOf(req), n);
  cache.set(n, { at: Date.now(), body });
  res.json(body);
});

export default router;
