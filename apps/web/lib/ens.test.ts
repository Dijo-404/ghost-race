import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  getEnsAddress: vi.fn(),
  getEnsText: vi.fn(),
  texts: {} as Record<string, string | null>,
  env: { ensName: 'moth.test.eth', sepoliaRpcUrl: 'https://rpc.test' },
}))

vi.mock('viem', () => ({
  createPublicClient: () => ({ getEnsAddress: mocks.getEnsAddress, getEnsText: mocks.getEnsText }),
  http: () => 'transport',
}))
vi.mock('viem/chains', () => ({ sepolia: { id: 11155111 } }))
vi.mock('./env', () => ({ env: mocks.env }))

import { getGhostTopics, resolveGhostIdentity } from './ens'

const TOPICS = '{"commits":"0.0.1","rounds":"0.0.2","ledger":"0.0.3"}'
const RECORD = '{"w":12,"l":9,"t":3,"n":24,"brier":0.231,"fortuneHit":"7/11","updated":"2026-12-05T10:00:00Z"}'

beforeEach(() => {
  mocks.env.sepoliaRpcUrl = 'https://rpc.test'
  mocks.texts = {
    'hedera.account': '0.0.9',
    'hedera.topics': TOPICS,
    'agent-context': 'Moth races on 5-minute ETH/USDC.',
    'agent-endpoint[x402]': 'https://api.test/api',
    'ghostrace.record': RECORD,
  }
  mocks.getEnsAddress.mockReset().mockResolvedValue('0x00000000000000000000000000000000000000aa')
  mocks.getEnsText.mockReset().mockImplementation(async ({ key }: { key: string }) => mocks.texts[key] ?? null)
})

describe('resolveGhostIdentity', () => {
  it('parses valid topics and the other records', async () => {
    const id = await resolveGhostIdentity('valid.test.eth')

    expect(id.source).toBe('ens')
    expect(id.error).toBeNull()
    expect(id.address).toBe('0x00000000000000000000000000000000000000aa')
    expect(id.accountId).toBe('0.0.9')
    expect(id.topics).toEqual({ commits: '0.0.1', rounds: '0.0.2', ledger: '0.0.3' })
    expect(id.endpoints.x402).toBe('https://api.test/api')
    expect(id.context).toBe('Moth races on 5-minute ETH/USDC.')
    expect(id.record).toEqual({
      w: 12, l: 9, t: 3, n: 24, brier: 0.231, fortuneHit: '7/11', updated: '2026-12-05T10:00:00Z',
    })
  })

  it('gives null topics for an invalid topic ID', async () => {
    mocks.texts['hedera.topics'] = '{"commits":"0.0.1","rounds":"moth","ledger":"0.0.3"}'

    const id = await resolveGhostIdentity('badtopic.test.eth')

    expect(id.source).toBe('ens')
    expect(id.topics).toBeNull()
  })

  it('gives null record for invalid record JSON', async () => {
    mocks.texts['ghostrace.record'] = '{"w":12,'

    const id = await resolveGhostIdentity('badrecord.test.eth')

    expect(id.record).toBeNull()
    expect(id.topics).toEqual({ commits: '0.0.1', rounds: '0.0.2', ledger: '0.0.3' })
  })

  it('keeps a record whose brier is null', async () => {
    mocks.texts['ghostrace.record'] = RECORD.replace('0.231', 'null')

    const id = await resolveGhostIdentity('nullbrier.test.eth')

    expect(id.record?.brier).toBeNull()
    expect(id.record?.n).toBe(24)
  })

  it('rejects a non-http endpoint and a malformed hedera account', async () => {
    mocks.texts['agent-endpoint[x402]'] = 'javascript:alert(1)'
    mocks.texts['hedera.account'] = '0.0.x'

    const id = await resolveGhostIdentity('badendpoint.test.eth')

    expect(id.endpoints.x402).toBeNull()
    expect(id.accountId).toBeNull()
  })

  it('falls back to env with an error when the RPC URL is empty', async () => {
    mocks.env.sepoliaRpcUrl = ''

    const id = await resolveGhostIdentity('norpc.test.eth')

    expect(id.source).toBe('env')
    expect(id.error).toMatch(/RPC/)
    expect(id.topics).toBeNull()
    expect(mocks.getEnsAddress).not.toHaveBeenCalled()
  })

  it('falls back to env with an error when the lookup throws', async () => {
    mocks.getEnsAddress.mockRejectedValue(new Error('https://rpc.test/secret-key timed out'))

    const id = await resolveGhostIdentity('throws.test.eth')

    expect(id.source).toBe('env')
    expect(id.error).toMatch(/ENS lookup failed/)
    expect(id.error).not.toContain('secret-key')
    expect(id.topics).toBeNull()
  })

  it('does not cache a fallback, so a later call retries the lookup', async () => {
    mocks.getEnsAddress.mockRejectedValueOnce(new Error('timeout'))

    expect((await resolveGhostIdentity('retry.test.eth')).source).toBe('env')
    expect((await resolveGhostIdentity('retry.test.eth')).source).toBe('ens')
    expect(mocks.getEnsAddress).toHaveBeenCalledTimes(2)
  })

  it('serves a resolved identity from the cache', async () => {
    await resolveGhostIdentity('cached.test.eth')
    await resolveGhostIdentity('cached.test.eth')

    expect(mocks.getEnsAddress).toHaveBeenCalledTimes(1)
  })

  it('refetches a cached identity after the TTL', async () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T10:00:00Z'))
    try {
      await resolveGhostIdentity('ttl.test.eth')
      vi.setSystemTime(new Date('2026-12-05T10:00:59Z'))
      await resolveGhostIdentity('ttl.test.eth')
      expect(mocks.getEnsAddress).toHaveBeenCalledTimes(1)

      vi.setSystemTime(new Date('2026-12-05T10:01:01Z'))
      await resolveGhostIdentity('ttl.test.eth')
      expect(mocks.getEnsAddress).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('normalizes the name, so an uppercase name resolves like lowercase', async () => {
    const id = await resolveGhostIdentity('Upper.Test.ETH')

    expect(id.source).toBe('ens')
    expect(mocks.getEnsAddress).toHaveBeenCalledWith({ name: 'upper.test.eth' })
    expect(mocks.getEnsText).toHaveBeenCalledWith({ name: 'upper.test.eth', key: 'hedera.topics' })
  })

  it('falls back to env for a name that does not normalize', async () => {
    const id = await resolveGhostIdentity('bad..test.eth')

    expect(id.source).toBe('env')
    expect(id.error).toMatch(/ENS lookup failed/)
    expect(mocks.getEnsAddress).not.toHaveBeenCalled()
  })

  it('falls back to env without a lookup for an empty name', async () => {
    const id = await resolveGhostIdentity('')

    expect(id.source).toBe('env')
    expect(id.name).toBe('moth.test.eth')
    expect(mocks.getEnsAddress).not.toHaveBeenCalled()
  })
})

describe('getGhostTopics', () => {
  it('returns the parsed topics', async () => {
    await expect(getGhostTopics('topics.test.eth')).resolves.toEqual({
      commits: '0.0.1', rounds: '0.0.2', ledger: '0.0.3',
    })
  })

  it('throws when the topics record is invalid', async () => {
    mocks.texts['hedera.topics'] = '["0.0.1"]'

    await expect(getGhostTopics('invalid.test.eth')).rejects.toThrow(/hedera.topics/)
  })
})
