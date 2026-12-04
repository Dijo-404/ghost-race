import { describe, expect, it } from 'vitest'
import { readEnv } from './env'

describe('readEnv', () => {
  it('falls back to safe defaults when variables are unset or empty', () => {
    const env = readEnv({ NEXT_PUBLIC_API_URL: '' })

    expect(env.apiUrl).toBe('http://localhost:8003')
    expect(env.mirrorUrl).toBe('https://testnet.mirrornode.hedera.com')
    expect(env.ensName).toBe('')
    expect(env.walletConnectProjectId).toBe('')
  })

  it('uses the public values that are set', () => {
    const env = readEnv({
      NEXT_PUBLIC_API_URL: 'https://api.example.test',
      NEXT_PUBLIC_ENS_NAME: 'moth.example.eth',
    })

    expect(env.apiUrl).toBe('https://api.example.test')
    expect(env.ensName).toBe('moth.example.eth')
    expect(env.mirrorUrl).toBe('https://testnet.mirrornode.hedera.com')
  })
})
