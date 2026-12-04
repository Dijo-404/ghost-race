import pg from 'pg'

export type * from './types.js'
export * from './refunds.js'

export function createPool(url: string): pg.Pool {
  return new pg.Pool({ connectionString: url })
}
