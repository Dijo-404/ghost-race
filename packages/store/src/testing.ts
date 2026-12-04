import type { Pool } from 'pg'

export interface TestDb {
  pool: Pool
  close(): Promise<void>
}

export function startTestDb(): Promise<TestDb> {
  throw new Error('not implemented')
}
