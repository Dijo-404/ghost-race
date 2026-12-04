import type { Pool } from 'pg'
import type { PicksRow } from './types.js'

export interface NewPick {
  round_id: string
  player_account: string
  choice: 'UP' | 'DOWN'
  payment_tx: string
  paid_at: string | null
}

export function insertPick(pool: Pool, pick: NewPick): Promise<PicksRow> {
  throw new Error('not implemented')
}

export function listPicksForRound(pool: Pool, roundId: string): Promise<PicksRow[]> {
  throw new Error('not implemented')
}

export function listPendingPicks(pool: Pool): Promise<PicksRow[]> {
  throw new Error('not implemented')
}

export function setPickHcsSeq(pool: Pool, id: string, hcsSeq: string, ledgerSeq: string | null): Promise<void> {
  throw new Error('not implemented')
}

export function setPickOutcome(pool: Pool, id: string, outcome: string, refundTx: string | null): Promise<void> {
  throw new Error('not implemented')
}
