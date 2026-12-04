import type { Pool } from 'pg'
import type { RoundsRow } from './types.js'

export type RoundUpsert = Pick<RoundsRow, 'id' | 'opens_at' | 'closes_at'> & Partial<RoundsRow>

const COLUMNS: (keyof RoundsRow)[] = [
  'id', 'opens_at', 'closes_at', 'status', 'commit_seq', 'commit_ts', 'open_quote', 'close_quote', 'move_bps',
  'ghost_dir', 'ghost_pup', 'brier', 'result', 'void_reason', 'reveal_seq', 'result_seq', 'result_ts', 'plan',
  'swap_tx', 'swap_error',
]
const JSON_COLUMNS = new Set<keyof RoundsRow>(['open_quote', 'close_quote', 'plan'])

export async function getRound(pool: Pool, id: string): Promise<RoundsRow | null> {
  const { rows } = await pool.query<RoundsRow>('select * from rounds where id = $1', [id])
  return rows[0] ?? null
}

export async function listRounds(pool: Pool, opts: { limit?: number } = {}): Promise<RoundsRow[]> {
  const { rows } = await pool.query<RoundsRow>('select * from rounds order by opens_at desc limit $1', [opts.limit ?? null])
  return rows
}

export async function upsertRound(pool: Pool, round: RoundUpsert): Promise<void> {
  const keys = COLUMNS.filter((key) => round[key] !== undefined)
  const values = keys.map((key) => (JSON_COLUMNS.has(key) && round[key] !== null ? JSON.stringify(round[key]) : round[key]))
  const marks = keys.map((_, i) => `$${i + 1}`)
  const sets = keys.filter((key) => key !== 'id').map((key) => `${key} = excluded.${key}`)
  await pool.query(
    `insert into rounds (${keys.join(', ')}) values (${marks.join(', ')}) on conflict (id) do update set ${sets.join(', ')}`,
    values,
  )
}
