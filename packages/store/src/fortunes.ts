import type { Pool } from 'pg'
import type { FortunesRow } from './types.js'
import { PaymentReplayedError, isUniqueViolation } from './picks.js'

export { PaymentReplayedError } from './picks.js'

export interface NewFortune {
  id: string
  buyer_account: string | null
  payment_tx: string
  commit_seq: string | null
  commit_ts: string | null
  deadline: Date | null
}

export type FortuneOutcomeUpdate = Partial<
  Pick<FortunesRow, 'status' | 'claim_json' | 'reveal_seq' | 'result_seq' | 'close_quote' | 'outcome'>
>

export interface FortuneOutcome {
  id: string
  outcome: string | null
}

const UPDATE_COLUMNS: (keyof FortuneOutcomeUpdate)[] = ['status', 'claim_json', 'reveal_seq', 'result_seq', 'close_quote', 'outcome']
const JSON_COLUMNS = new Set<keyof FortuneOutcomeUpdate>(['claim_json', 'close_quote'])

export async function insertFortune(pool: Pool, fortune: NewFortune): Promise<FortunesRow> {
  try {
    await pool.query(
      'insert into fortunes (id, buyer_account, payment_tx, commit_seq, commit_ts, deadline) values ($1, $2, $3, $4, $5, $6) on conflict (id) do nothing',
      [fortune.id, fortune.buyer_account, fortune.payment_tx, fortune.commit_seq, fortune.commit_ts, fortune.deadline],
    )
  } catch (err) {
    if (isUniqueViolation(err, 'fortunes_payment_tx_key')) throw new PaymentReplayedError()
    throw err
  }
  const row = await getFortune(pool, fortune.id)
  if (!row) throw new Error(`fortune not found after insert: ${fortune.id}`)
  return row
}

export async function getFortune(pool: Pool, id: string): Promise<FortunesRow | null> {
  const { rows } = await pool.query<FortunesRow>('select * from fortunes where id = $1', [id])
  return rows[0] ?? null
}

export async function listFortunes(pool: Pool): Promise<FortunesRow[]> {
  const { rows } = await pool.query<FortunesRow>('select * from fortunes order by created_at, id')
  return rows
}

export async function updateFortune(pool: Pool, id: string, patch: FortuneOutcomeUpdate): Promise<void> {
  const keys = UPDATE_COLUMNS.filter((key) => patch[key] !== undefined)
  if (keys.length === 0) return
  const sets = keys.map((key, i) => `${key} = $${i + 2}`)
  const values = keys.map((key) => (JSON_COLUMNS.has(key) && patch[key] !== null ? JSON.stringify(patch[key]) : patch[key]))
  const { rowCount } = await pool.query(`update fortunes set ${sets.join(', ')} where id = $1`, [id, ...values])
  if (!rowCount) throw new Error(`fortune not found: ${id}`)
}

export async function listDueFortunes(pool: Pool, now: Date): Promise<FortunesRow[]> {
  const { rows } = await pool.query<FortunesRow>(
    'select * from fortunes where deadline <= $1 and outcome is null order by deadline, id',
    [now],
  )
  return rows
}

export async function listRevealedFortuneOutcomes(pool: Pool): Promise<FortuneOutcome[]> {
  const { rows } = await pool.query<FortuneOutcome>("select id, outcome from fortunes where status = 'revealed' order by id")
  return rows
}
