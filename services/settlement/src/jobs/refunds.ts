import type { Pool } from 'pg'
import { failPendingRefund, listDuePendingRefunds, markRefundDone, type PendingRefundsRow } from '@ghost/store'
import type { Job } from '../ctx.js'
import { ghostFromContext, type GhostClient } from '../ghostclient.js'
import type { Logger } from '../log.js'
import { runScheduler, type Lease } from '../rounds.js'

const POLL_MS = 60_000

export interface RefundStore {
  due(now: Date): Promise<PendingRefundsRow[]>
  done(id: string, now: Date): Promise<void>
  failed(id: string, error: string, now: Date): Promise<void>
}

export type RefundRetryDeps = {
  store: RefundStore
  ghost: Pick<GhostClient, 'refund'>
  clock: () => Date
  log: Logger
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

// Ghost refunds are idempotent per (roundId, account), so a retry after a lost write is safe.
export function createRefundRetry(deps: RefundRetryDeps): () => Promise<void> {
  const quietly = (label: string, write: Promise<void>, fields: Record<string, unknown>) =>
    write.catch((err) => deps.log.error(label, { ...fields, error: errorText(err) }))

  return async () => {
    let due: PendingRefundsRow[]
    try {
      due = await deps.store.due(deps.clock())
    } catch (err) {
      deps.log.error('pending refund scan failed', { error: errorText(err) })
      return
    }
    for (const row of due) {
      const fields = { payment_tx: row.payment_tx, fortune_id: row.ref, amount_tinybar: row.amount_tinybar }
      if (row.payer === null) {
        deps.log.error('pending refund has no payer, refund by hand', fields)
        continue
      }
      try {
        await deps.ghost.refund({ roundId: row.ref, account: row.payer, amountTinybar: row.amount_tinybar, reason: row.reason })
      } catch (err) {
        deps.log.warn('pending refund retry failed', { ...fields, attempts: row.attempts + 1, error: errorText(err) })
        await quietly('pending refund attempt not recorded', deps.store.failed(row.id, errorText(err), deps.clock()), fields)
        continue
      }
      await quietly('pending refund done not recorded', deps.store.done(row.id, deps.clock()), fields)
      deps.log.info('pending refund sent', fields)
    }
  }
}

// Session-level lock on its own key, so refund retries never block the other jobs.
async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>("select pg_try_advisory_lock(hashtext('ghost-race-refunds')) as ok")
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

const refunds: Job = {
  name: 'refunds',
  async start(ctx) {
    const pool = ctx.pool()
    const retry = createRefundRetry({
      store: {
        due: (now) => listDuePendingRefunds(pool, now),
        done: (id, now) => markRefundDone(pool, id, now),
        failed: (id, error, now) => failPendingRefund(pool, id, error, now),
      },
      ghost: ghostFromContext(ctx),
      clock: ctx.clock,
      log: ctx.log,
    })
    let last = Number.NEGATIVE_INFINITY
    return runScheduler({
      log: ctx.log,
      lock: () => tryLock(pool),
      tick: () => {
        const now = ctx.clock().getTime()
        if (now - last < POLL_MS) return Promise.resolve()
        last = now
        return retry()
      },
    })
  },
}

export default refunds
