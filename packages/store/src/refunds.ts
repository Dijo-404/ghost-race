import type { Pool } from 'pg'
import type { PendingRefundsRow } from './types.js'

export interface NewPendingRefund {
  payment_tx: string
  payer: string | null
  amount_tinybar: string
  ref: string
  reason: 'fortune_seal_failed'
}

// The first record for a payment wins, so a replayed paid request reuses it and never queues a second refund.
export async function recordPendingRefund(pool: Pool, refund: NewPendingRefund): Promise<PendingRefundsRow> {
  await pool.query(
    'insert into pending_refunds (payment_tx, payer, amount_tinybar, ref, reason) values ($1, $2, $3, $4, $5) on conflict (payment_tx) do nothing',
    [refund.payment_tx, refund.payer, refund.amount_tinybar, refund.ref, refund.reason],
  )
  const { rows } = await pool.query<PendingRefundsRow>('select * from pending_refunds where payment_tx = $1', [refund.payment_tx])
  if (!rows[0]) throw new Error(`pending refund not found after insert: ${refund.payment_tx}`)
  return rows[0]
}

export async function listDuePendingRefunds(pool: Pool, now: Date): Promise<PendingRefundsRow[]> {
  const { rows } = await pool.query<PendingRefundsRow>(
    "select * from pending_refunds where status = 'pending' and next_attempt_at <= $1 order by id",
    [now],
  )
  return rows
}

export async function markRefundDone(pool: Pool, id: string, now: Date): Promise<void> {
  await pool.query("update pending_refunds set status = 'done', done_at = $2, last_error = null where id = $1", [id, now])
}

// Retry delay doubles per attempt, from 1 minute up to 1 hour.
export async function failPendingRefund(pool: Pool, id: string, error: string, now: Date): Promise<void> {
  await pool.query(
    `update pending_refunds
       set attempts = attempts + 1,
           last_error = $2,
           next_attempt_at = $3::timestamptz + least(interval '1 minute' * power(2, least(attempts, 6)), interval '1 hour')
     where id = $1 and status = 'pending'`,
    [id, error, now],
  )
}
