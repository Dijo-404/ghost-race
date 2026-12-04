import type { Pool } from 'pg'
import type { LedgerRow } from './types.js'

export function upsertLedgerEntry(pool: Pool, entry: LedgerRow): Promise<void> {
  throw new Error('not implemented')
}

export function listLedgerEntries(pool: Pool, limit: number): Promise<LedgerRow[]> {
  throw new Error('not implemented')
}
