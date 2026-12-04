import type { Pool } from 'pg'
import { listDueFortunes } from '@ghost/store/fortunes'
import { getKv, setKv } from '@ghost/store/kv'
import type { Job } from '../ctx.js'
import { createFortunes } from '../fortunes.js'
import { ghostFromContext } from '../ghostclient.js'
import { createHcsPublisher } from '../hcs.js'
import { recordFortuneRevenue } from '../ledger.js'
import { verifyPayment } from '../payments.js'
import { runScheduler, type Lease } from '../rounds.js'
import { sharedClient } from '../uniswap.js'

const POLL_MS = 15_000

// Session-level lock on its own key, so the fortune job never blocks the scheduler or picks.
async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext('ghost-race-fortunes')) as ok",
    )
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

const fortunes: Job = {
  name: 'fortunes',
  async start(ctx) {
    const pool = ctx.pool()
    const hcs = createHcsPublisher(ctx.config)
    let engine: ReturnType<typeof createFortunes> | undefined
    let last = Number.NEGATIVE_INFINITY
    return runScheduler({
      log: ctx.log,
      lock: () => tryLock(pool),
      tick: () => {
        const now = ctx.clock().getTime()
        if (now - last < POLL_MS) return Promise.resolve()
        last = now
        engine ??= createFortunes({
          store: {
            due: (at) => listDueFortunes(pool, at),
            getKv: (key) => getKv(pool, key),
            setKv: (key, value) => setKv(pool, key, value),
          },
          quote: (req, opts) => sharedClient(ctx).quote(req, opts),
          ghost: ghostFromContext(ctx),
          hcs,
          verify: (tx, expect) =>
            verifyPayment(tx, expect, { fetch: ctx.fetch, mirrorUrl: ctx.config.MIRROR_NODE_URL }),
          recordRevenue: (args) => recordFortuneRevenue(hcs, args),
          config: ctx.config,
          clock: ctx.clock,
          log: ctx.log,
        })
        return engine.tick()
      },
    })
  },
}

export default fortunes
