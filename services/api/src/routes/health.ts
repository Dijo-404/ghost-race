import { Router } from 'express';
import { ctxOf, type Ctx } from '../ctx.js';

const VERSION = '0.1.0';
const PEER_TIMEOUT_MS = 2500;

const router = Router();

async function peerUp(ctx: Ctx, base: string): Promise<boolean> {
  try {
    const url = new URL('/health', base);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    const res = await ctx.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(PEER_TIMEOUT_MS) });
    if (!res.ok) return false;
    const body: unknown = await res.json();
    return typeof body === 'object' && body !== null && (body as { ok?: unknown }).ok === true;
  } catch {
    return false;
  }
}

router.get('/health', async (req, res) => {
  const ctx = ctxOf(req);
  const db = await Promise.resolve()
    .then(() => ctx.pool().query('select 1'))
    .then(() => true)
    .catch(() => false);
  const mirror = await ctx
    .fetch(new URL('/api/v1/network/nodes?limit=1', ctx.config.MIRROR_NODE_URL), {
      signal: AbortSignal.timeout(3000),
    })
    .then((r) => r.ok)
    .catch(() => false);
  const [ghost, settlement] = await Promise.all([
    peerUp(ctx, ctx.config.GHOST_URL),
    peerUp(ctx, ctx.config.SETTLEMENT_URL),
  ]);
  res.json({ ok: db && mirror && ghost && settlement, version: VERSION, db, mirror, ghost, settlement });
});

export default router;
