import { describe, expect, it } from 'vitest'
import { revealLookup } from './results.js'

const config = { MIRROR_NODE_URL: 'https://mirror.test', TOPIC_COMMITS: '0.0.5001' }

function fake(body: unknown, status = 200) {
  const urls: string[] = []
  const fetchFn = (async (url: string) => {
    urls.push(String(url))
    return new Response(JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { fetchFn, urls }
}

describe('revealLookup', () => {
  it('reads the reveal sequence from the commits topic', async () => {
    const reveal = {
      v: 1,
      type: 'reveal',
      game: 'race',
      id: 'r-2026-12-05T10:05Z',
      plan: { dir: 'FLAT', maxSlipBps: 50, pUp: 0.5, sizeUsd: 0 },
      salt: 'a'.repeat(64),
      swapTx: null,
      swapError: 'not_planned',
    }
    const message = Buffer.from(JSON.stringify(reveal)).toString('base64')
    const { fetchFn, urls } = fake({ consensus_timestamp: '1796455804.960933473', message, sequence_number: 3, topic_id: '0.0.5001' })
    expect(await revealLookup(config, fetchFn)('3')).toBe('1796455804.960933473')
    expect(urls).toEqual(['https://mirror.test/api/v1/topics/0.0.5001/messages/3'])
  })

  it('returns null when the message is not on the commits topic yet', async () => {
    const { fetchFn } = fake({ _status: { messages: [{ message: 'Not found' }] } }, 404)
    expect(await revealLookup(config, fetchFn)('9')).toBeNull()
  })
})
