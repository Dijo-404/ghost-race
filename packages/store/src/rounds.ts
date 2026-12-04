import type { Pool } from 'pg'
import type { RoundsRow } from './types.js'

export type RoundUpsert = Pick<RoundsRow, 'id' | 'opens_at' | 'closes_at'> & Partial<RoundsRow>

export function getRound(pool: Pool, id: string): Promise<RoundsRow | null> {
  throw new Error('not implemented')
}

export function listRecentRounds(pool: Pool, limit: number): Promise<RoundsRow[]> {
  throw new Error('not implemented')
}

export function upsertRound(pool: Pool, round: RoundUpsert): Promise<void> {
  throw new Error('not implemented')
}
