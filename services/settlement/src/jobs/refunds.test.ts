import { describe, expect, it, vi } from 'vitest'
import type { PendingRefundsRow } from '@ghost/store'
import type { GhostClient } from '../ghostclient.js'
import { createLogger } from '../log.js'
import { createRefundRetry, type RefundStore } from './refunds.js'

const T0 = new Date('2026-12-04T10:00:00Z')
const MINUTE = 60_000

function row(id: number, payment: string, payer: string | null = '0.0.123456'): PendingRefundsRow {
  return {
    id: String(id),
    payment_tx: payment,
    payer,
    amount_tinybar: '100000000',
    ref: `f-0000000${id}`,
    reason: 'fortune_seal_failed',
    status: 'pending',
    attempts: 0,
    last_error: null,
    next_attempt_at: T0,
    created_at: T0,
    done_at: null,
  }
}

// Mirrors the SQL: due rows are pending and past their retry time; a failure pushes the retry out a minute.
function fakeStore(rows: PendingRefundsRow[]) {
  const byId = new Map(rows.map((r) => [r.id, { ...r }]))
  const store: RefundStore & { byId: typeof byId } = {
    byId,
    due: async (now) =>
      [...byId.values()]
        .filter((r) => r.status === 'pending' && r.next_attempt_at <= now)
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((r) => ({ ...r })),
    done: async (id, now) => {
      const r = byId.get(id)
      if (r) Object.assign(r, { status: 'done', done_at: now, last_error: null })
    },
    failed: async (id, error, now) => {
      const r = byId.get(id)
      if (r && r.status === 'pending') {
        Object.assign(r, { attempts: r.attempts + 1, last_error: error, next_attempt_at: new Date(now.getTime() + MINUTE) })
      }
    },
  }
  return store
}

function harness(
  rows: PendingRefundsRow[],
  opts: { store?: (base: RefundStore) => Partial<RefundStore>; refund?: GhostClient['refund'] } = {},
) {
  const lines: string[] = []
  const base = fakeStore(rows)
  const refund = vi.fn<GhostClient['refund']>(opts.refund ?? (async () => ({ tx: '0.0.G@1' })))
  let now = T0
  const retry = createRefundRetry({
    store: { ...base, ...opts.store?.(base) },
    ghost: { refund } as unknown as Pick<GhostClient, 'refund'>,
    clock: () => now,
    log: createLogger((line) => lines.push(line)),
  })
  return {
    store: base,
    refund,
    lines,
    retry,
    at: (ms: number) => {
      now = new Date(T0.getTime() + ms)
    },
  }
}

const logged = (lines: string[]) => lines.map((l) => JSON.parse(l) as { level: string; msg: string; [k: string]: unknown })

describe('pending refund retry', () => {
  it('sends the stored fortune ID, payer, amount and reason to ghost, then marks the row done', async () => {
    const h = harness([row(1, '0.0.1@1')])
    await h.retry()
    expect(h.refund).toHaveBeenCalledWith({
      roundId: 'f-00000001',
      account: '0.0.123456',
      amountTinybar: '100000000',
      reason: 'fortune_seal_failed',
    })
    expect(h.store.byId.get('1')).toMatchObject({ status: 'done', last_error: null })
  })

  it('keeps the row pending with the error when ghost is still down, and waits before retrying', async () => {
    const h = harness([row(1, '0.0.1@1')], {
      refund: async () => {
        throw new Error('ghost 503')
      },
    })
    await h.retry()
    expect(h.store.byId.get('1')).toMatchObject({ status: 'pending', attempts: 1, last_error: 'ghost 503' })
    await h.retry()
    expect(h.refund).toHaveBeenCalledTimes(1)
    h.at(MINUTE)
    await h.retry()
    expect(h.refund).toHaveBeenCalledTimes(2)
  })

  it('keeps going through other rows when one refund fails', async () => {
    const h = harness([row(1, '0.0.1@1'), row(2, '0.0.1@2')], {
      refund: async (req) => {
        if (req.roundId === 'f-00000001') throw new Error('down')
        return { tx: '0.0.G@2' }
      },
    })
    await h.retry()
    expect(h.store.byId.get('1')?.status).toBe('pending')
    expect(h.store.byId.get('2')?.status).toBe('done')
  })

  it('does not call ghost again for a row already done, so a second run is a no-op', async () => {
    const h = harness([row(1, '0.0.1@1')])
    await h.retry()
    await h.retry()
    expect(h.refund).toHaveBeenCalledTimes(1)
  })

  it('retries a refund whose done write was lost, sending ghost the same request again', async () => {
    let failDone = true
    const h = harness([row(1, '0.0.1@1')], {
      store: (base) => ({
        done: async (id, now) => {
          if (failDone) {
            failDone = false
            throw new Error('db reset')
          }
          return base.done(id, now)
        },
      }),
    })
    await h.retry()
    expect(h.store.byId.get('1')?.status).toBe('pending')
    await h.retry()
    expect(h.refund).toHaveBeenCalledTimes(2)
    expect(h.refund.mock.calls[0]?.[0]).toEqual(h.refund.mock.calls[1]?.[0])
    expect(h.store.byId.get('1')?.status).toBe('done')
  })

  it('does not refund a row with no payer, and logs an error that names the payment tx', async () => {
    const h = harness([row(1, '0.0.9@7', null), row(2, '0.0.1@2')])
    await h.retry()
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.store.byId.get('1')?.status).toBe('pending')
    const errors = logged(h.lines).filter((l) => l.level === 'error')
    expect(errors).toEqual([expect.objectContaining({ payment_tx: '0.0.9@7', fortune_id: 'f-00000001' })])
  })

  it('does nothing when no refund is due yet', async () => {
    const h = harness([row(1, '0.0.1@1')])
    h.store.byId.get('1')!.next_attempt_at = new Date(T0.getTime() + MINUTE)
    await h.retry()
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('never throws, even when the scan or ghost fails outright', async () => {
    const scanDown = harness([], {
      store: () => ({
        due: async () => {
          throw new Error('db down')
        },
      }),
    })
    await expect(scanDown.retry()).resolves.toBeUndefined()
    expect(logged(scanDown.lines)).toEqual([expect.objectContaining({ level: 'error', error: 'db down' })])

    const ghostOdd = harness([row(1, '0.0.1@1')], {
      refund: async () => {
        throw 'plain string'
      },
    })
    await expect(ghostOdd.retry()).resolves.toBeUndefined()
    expect(ghostOdd.store.byId.get('1')?.last_error).toBe('plain string')
  })
})
