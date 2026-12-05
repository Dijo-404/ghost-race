import { afterEach, describe, expect, it, vi } from 'vitest'
import { hashscanAccount, siteIds, siteLinks } from './site'

afterEach(() => vi.unstubAllEnvs())

describe('siteIds', () => {
  it('reads the topic and account IDs from the public environment', () => {
    vi.stubEnv('NEXT_PUBLIC_TOPIC_COMMITS', '0.0.100')
    vi.stubEnv('NEXT_PUBLIC_TOPIC_ROUNDS', '0.0.101')
    vi.stubEnv('NEXT_PUBLIC_TOPIC_LEDGER', '0.0.102')
    vi.stubEnv('NEXT_PUBLIC_GHOST_ACCOUNT_ID', '0.0.103')
    expect(siteIds()).toEqual({ commits: '0.0.100', rounds: '0.0.101', ledger: '0.0.102', ghostAccount: '0.0.103' })
  })

  it('returns empty strings when nothing is configured', () => {
    vi.stubEnv('NEXT_PUBLIC_TOPIC_COMMITS', '')
    vi.stubEnv('NEXT_PUBLIC_TOPIC_ROUNDS', '')
    vi.stubEnv('NEXT_PUBLIC_TOPIC_LEDGER', '')
    vi.stubEnv('NEXT_PUBLIC_GHOST_ACCOUNT_ID', '')
    expect(siteIds()).toEqual({ commits: '', rounds: '', ledger: '', ghostAccount: '' })
  })
})

describe('site links', () => {
  it('points the account at HashScan testnet', () => {
    expect(hashscanAccount('0.0.103')).toBe('https://hashscan.io/testnet/account/0.0.103')
  })

  it('keeps the docs links inside the repository', () => {
    expect(siteLinks.docs.startsWith('https://github.com/')).toBe(true)
  })
})
