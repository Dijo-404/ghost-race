import type { Pool } from 'pg'
import type { FortunesRow } from './types.js'

export interface NewFortune {
  id: string
  buyer_account: string | null
  payment_tx: string
  commit_seq: string | null
  commit_ts: string | null
  deadline: Date | null
}

export type FortuneOutcomeUpdate = Partial<Pick<FortunesRow, 'status' | 'claim_json' | 'reveal_seq' | 'close_quote' | 'outcome'>>

export function insertFortune(pool: Pool, fortune: NewFortune): Promise<FortunesRow> {
  throw new Error('not implemented')
}

export function getFortune(pool: Pool, id: string): Promise<FortunesRow | null> {
  throw new Error('not implemented')
}

export function updateFortune(pool: Pool, id: string, patch: FortuneOutcomeUpdate): Promise<void> {
  throw new Error('not implemented')
}
