import type { Pool } from 'pg'

export function getKv<T = unknown>(pool: Pool, key: string): Promise<T | null> {
  throw new Error('not implemented')
}

export function setKv(pool: Pool, key: string, value: unknown): Promise<void> {
  throw new Error('not implemented')
}
