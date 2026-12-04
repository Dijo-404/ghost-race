import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from './migrate.js'
import {
  failPendingRefund,
  listDuePendingRefunds,
  markRefundDone,
  recordPendingRefund,
  type NewPendingRefund,
} from './refunds.js'
import { startTestDb, type TestDb } from './testing.js'

let db: TestDb

beforeAll(async () => {
  db = await startTestDb()
  await migrate(db.pool)
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.pool.query('truncate pending_refunds')
})

const refund = (payment: string, payer: string | null = '0.0.123456'): NewPendingRefund => ({
  payment_tx: payment,
  payer,
  amount_tinybar: '100000000',
  ref: `f-${payment}`,
  reason: 'fortune_seal_failed',
})

const EARLY = new Date('2000-01-01T00:00:00Z')
const LATE = new Date('2100-01-01T00:00:00Z')

describe('recordPendingRefund', () => {
  it('stores a pending row with the payer, amount, fortune ID and reason', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    expect(row).toMatchObject({
      payment_tx: '0.0.1@1',
      payer: '0.0.123456',
      amount_tinybar: '100000000',
      ref: 'f-0.0.1@1',
      reason: 'fortune_seal_failed',
      status: 'pending',
      attempts: 0,
      last_error: null,
      done_at: null,
    })
  })

  it('keeps the first row for a payment that is recorded again', async () => {
    const first = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    const again = await recordPendingRefund(db.pool, { ...refund('0.0.1@1'), ref: 'f-other' })
    expect(again.id).toBe(first.id)
    expect(again.ref).toBe(first.ref)
    const { rows } = await db.pool.query('select count(*)::int as n from pending_refunds')
    expect(rows[0]).toEqual({ n: 1 })
  })

  it('stores a row with no payer so a human can reconcile it', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.2@1', null))
    expect(row.payer).toBeNull()
    expect(row.payment_tx).toBe('0.0.2@1')
  })
})

describe('listDuePendingRefunds', () => {
  it('lists pending rows that are due at the given time, oldest first', async () => {
    const a = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    const b = await recordPendingRefund(db.pool, refund('0.0.1@2'))
    expect((await listDuePendingRefunds(db.pool, LATE)).map((r) => r.id)).toEqual([a.id, b.id])
  })

  it('skips rows not yet due and rows already done', async () => {
    const a = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    await recordPendingRefund(db.pool, refund('0.0.1@2'))
    await markRefundDone(db.pool, a.id, LATE)
    expect(await listDuePendingRefunds(db.pool, EARLY)).toEqual([])
    expect((await listDuePendingRefunds(db.pool, LATE)).map((r) => r.payment_tx)).toEqual(['0.0.1@2'])
  })
})

describe('failPendingRefund', () => {
  it('counts the attempt, keeps the error and waits before the next attempt', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    await failPendingRefund(db.pool, row.id, 'ghost unreachable', EARLY)
    const [after] = await listDuePendingRefunds(db.pool, new Date('2000-01-01T00:01:00Z'))
    expect(after).toMatchObject({ attempts: 1, last_error: 'ghost unreachable', status: 'pending' })
    expect(await listDuePendingRefunds(db.pool, new Date('2000-01-01T00:00:59Z'))).toEqual([])
  })

  it('doubles the wait per attempt and caps it at one hour', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    for (let i = 0; i < 10; i++) await failPendingRefund(db.pool, row.id, 'down', EARLY)
    const { rows } = await db.pool.query<{ gap: string }>(
      'select extract(epoch from next_attempt_at - $1::timestamptz)::text as gap from pending_refunds where id = $2',
      [EARLY, row.id],
    )
    expect(Number(rows[0]?.gap)).toBe(3600)
  })

  it('keeps counting and stays capped at one hour after many failures', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    for (let i = 0; i < 100; i++) await failPendingRefund(db.pool, row.id, 'down', EARLY)
    const { rows } = await db.pool.query<{ attempts: number; gap: string }>(
      'select attempts, extract(epoch from next_attempt_at - $1::timestamptz)::text as gap from pending_refunds where id = $2',
      [EARLY, row.id],
    )
    expect(rows[0]?.attempts).toBe(100)
    expect(Number(rows[0]?.gap)).toBe(3600)
  })

  it('does not change a row already done', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    await markRefundDone(db.pool, row.id, EARLY)
    await failPendingRefund(db.pool, row.id, 'late error', EARLY)
    const { rows } = await db.pool.query<{ attempts: number; status: string; last_error: string | null }>(
      'select attempts, status, last_error from pending_refunds where id = $1',
      [row.id],
    )
    expect(rows[0]).toEqual({ attempts: 0, status: 'done', last_error: null })
  })
})

describe('markRefundDone', () => {
  it('marks the row done with its time and clears the last error', async () => {
    const row = await recordPendingRefund(db.pool, refund('0.0.1@1'))
    await failPendingRefund(db.pool, row.id, 'down', EARLY)
    await markRefundDone(db.pool, row.id, EARLY)
    const { rows } = await db.pool.query<{ status: string; done_at: Date; last_error: string | null }>(
      'select status, done_at, last_error from pending_refunds where id = $1',
      [row.id],
    )
    expect(rows[0]).toMatchObject({ status: 'done', last_error: null })
    expect(rows[0]?.done_at.toISOString()).toBe(EARLY.toISOString())
  })
})
