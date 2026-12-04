import type { Pool } from 'pg'

export function getCursor(pool: Pool, topicId: string): Promise<string> {
  throw new Error('not implemented')
}

export function setCursor(pool: Pool, topicId: string, lastSeq: string): Promise<void> {
  throw new Error('not implemented')
}
