import { Router } from 'express';
import { ctxOf } from '../ctx.js';

const VERSION = '0.1.0';

const router = Router();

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
  res.json({ ok: db && mirror, version: VERSION, db, mirror });
});

export default router;
