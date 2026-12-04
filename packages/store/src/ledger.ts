import type { Pool } from 'pg'
import type { LedgerRow } from './types.js'

export async function upsertLedgerEntry(pool: Pool, entry: LedgerRow): Promise<void> {
  await pool.query(
    `insert into ledger (seq, consensus_ts, kind, source, amount_tinybar, unit, counterparty, payee, tx, ref, is_team)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (seq) do update set consensus_ts = excluded.consensus_ts, kind = excluded.kind, source = excluded.source,
       amount_tinybar = excluded.amount_tinybar, unit = excluded.unit, counterparty = excluded.counterparty,
       payee = excluded.payee, tx = excluded.tx, ref = excluded.ref, is_team = excluded.is_team`,
    [
      entry.seq, entry.consensus_ts, entry.kind, entry.source, entry.amount_tinybar, entry.unit,
      entry.counterparty, entry.payee, entry.tx, entry.ref, entry.is_team,
    ],
  )
}

export async function listLedger(pool: Pool, opts: { limit?: number } = {}): Promise<LedgerRow[]> {
  const { rows } = await pool.query<LedgerRow>('select * from ledger order by seq desc limit $1', [opts.limit ?? null])
  return rows
}
