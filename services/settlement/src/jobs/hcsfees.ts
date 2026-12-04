import type { Pool } from 'pg'
import { createHcsPublisher, type HcsPublisher } from '../hcs.js'
import type { Context, Job } from '../ctx.js'
import { feeMessage, runHcsFees, type FeeEntry, type FeeKv } from '../hcsfees.js'
import { runScheduler, type Lease } from '../rounds.js'

const PASS_MS = 60_000

// Session-level lock on its own key: a second settlement instance never runs a fee pass.
async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext('ghost-race-hcsfees')) as ok",
    )
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

export function startHcsFees(
  ctx: Context,
  opts: { hcs: Pick<HcsPublisher, 'publish'>; lock: () => Promise<Lease | null>; kv?: FeeKv },
): () => Promise<void> {
  let last = Number.NEGATIVE_INFINITY
  return runScheduler({
    log: ctx.log,
    lock: opts.lock,
    tick: () => {
      const now = ctx.clock().getTime()
      if (now - last < PASS_MS) return Promise.resolve()
      last = now
      return runHcsFees(ctx, {
        record: (e: FeeEntry) => opts.hcs.publish('ledger', feeMessage(e)),
        kv: opts.kv,
      })
    },
  })
}

const hcsfees: Job = {
  name: 'hcsfees',
  async start(ctx) {
    const pool = ctx.pool()
    return startHcsFees(ctx, { hcs: createHcsPublisher(ctx.config), lock: () => tryLock(pool) })
  },
}

export default hcsfees
