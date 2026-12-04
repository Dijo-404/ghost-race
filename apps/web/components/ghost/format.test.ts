import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  texts: {} as Record<string, string | null>,
}))

vi.mock('viem', () => ({
  createPublicClient: () => ({
    getEnsAddress: async () => null,
    getEnsText: async ({ key }: { key: string }) => mocks.texts[key] ?? null,
  }),
  http: () => 'transport',
}))
vi.mock('viem/chains', () => ({ sepolia: { id: 11155111 } }))
vi.mock('../../lib/env', () => ({
  env: { ensName: 'ghost.test.eth', sepoliaRpcUrl: 'https://rpc.test' },
}))

import { resolveGhostIdentity } from '../../lib/ens'
import { smallSampleNote } from './format'

beforeEach(() => {
  mocks.texts = {}
})

describe('smallSampleNote', () => {
  it('returns the note under 30 rounds and null from 30', () => {
    expect(smallSampleNote(29)).toBe('Under 30 rounds proves nothing about long-run skill.')
    expect(smallSampleNote(30)).toBeNull()
  })
})

// parseRecord is private to lib/ens.ts, so it is reached through resolveGhostIdentity.
describe('parseRecord via resolveGhostIdentity', () => {
  it('returns null for a record that is not JSON or lacks fields', async () => {
    mocks.texts = { 'ghostrace.record': 'not json' }
    expect((await resolveGhostIdentity('a.test.eth')).record).toBeNull()

    mocks.texts = { 'ghostrace.record': '{"l":1,"t":0,"n":1}' }
    expect((await resolveGhostIdentity('b.test.eth')).record).toBeNull()
  })

  it('returns the record for a valid JSON record', async () => {
    mocks.texts = {
      'ghostrace.record': '{"w":1,"l":1,"t":0,"n":2,"brier":0.25,"fortuneHit":"1/2","updated":"2026-12-05T10:00:00Z"}',
    }
    expect((await resolveGhostIdentity('c.test.eth')).record?.n).toBe(2)
  })
})
