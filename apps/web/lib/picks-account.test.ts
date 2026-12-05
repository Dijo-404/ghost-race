import { afterEach, describe, expect, it, vi } from 'vitest'

const flags = vi.hoisted(() => ({ devPlayerAccount: '0.0.9' }))
vi.mock('./env', () => ({
  env: {
    get devPlayerAccount() {
      return flags.devPlayerAccount
    },
  },
}))

import { pickAccount } from './picks-account'

afterEach(() => {
  vi.unstubAllEnvs()
  flags.devPlayerAccount = '0.0.9'
})

describe('pickAccount', () => {
  it('uses the connected wallet when there is one', () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
    expect(pickAccount('0.0.5')).toBe('0.0.5')
  })

  it('uses the dev account only in mock mode', () => {
    expect(pickAccount(null)).toBeNull()
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
    expect(pickAccount(null)).toBe('0.0.9')
  })

  it('has no account in mock mode without a dev account', () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
    flags.devPlayerAccount = ''
    expect(pickAccount(null)).toBeNull()
  })
})
