import pg, { type Pool } from 'pg'
import type { Config } from './config.js'
import { createLogger, type Logger } from './log.js'

export type Context = {
  config: Config
  log: Logger
  clock: () => Date
  fetch: typeof fetch
  pool: () => Pool
  close: () => Promise<void>
}

export type Job = {
  name: string
  start: (ctx: Context) => Promise<(() => Promise<void>) | void>
}

export type ContextOverrides = Partial<Pick<Context, 'log' | 'clock' | 'fetch'>>

export function createContext(config: Config, overrides: ContextOverrides = {}): Context {
  let pool: Pool | undefined
  return {
    config,
    log: overrides.log ?? createLogger(),
    clock: overrides.clock ?? (() => new Date()),
    fetch: overrides.fetch ?? fetch,
    pool: () => {
      if (!config.DATABASE_URL) throw new Error('DATABASE_URL is not set')
      pool ??= new pg.Pool({ connectionString: config.DATABASE_URL })
      return pool
    },
    close: async () => {
      await pool?.end()
    },
  }
}
