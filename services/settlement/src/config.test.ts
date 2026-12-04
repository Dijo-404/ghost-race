import { describe, expect, it } from 'vitest'
import { loadConfig } from './config.js'

describe('loadConfig', () => {
  it('runs with no environment and falls back to local-dev defaults', () => {
    const config = loadConfig({})
    expect(config.SETTLEMENT_PORT).toBe(8002)
    expect(config.GHOST_URL).toBe('http://localhost:8001')
    expect(config.ROUND_SECONDS).toBe(300)
    expect(config.GHOST_PAUSED).toBe(false)
    expect(config.TEAM_ACCOUNTS).toEqual([])
    expect(config.INTERNAL_TOKEN).toBe('')
  })

  it('splits TEAM_ACCOUNTS and reads GHOST_PAUSED', () => {
    const config = loadConfig({ TEAM_ACCOUNTS: '0.0.111, 0.0.222,', GHOST_PAUSED: 'true' })
    expect(config.TEAM_ACCOUNTS).toEqual(['0.0.111', '0.0.222'])
    expect(config.GHOST_PAUSED).toBe(true)
  })

  it('rejects a port that is not a number', () => {
    expect(() => loadConfig({ SETTLEMENT_PORT: 'abc' })).toThrow()
  })
})
