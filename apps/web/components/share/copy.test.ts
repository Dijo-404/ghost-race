import { describe, expect, it, vi } from 'vitest'
import type { Fortune } from '../../lib/api.types'
import { copyText, countdown, ogCopy, safeUrl, siteOrigin } from './copy'

const DEADLINE = '2026-12-06T10:07:31Z'
const CLAIM = 'ETH/USD closes below 3400 at the deadline'
const COMMIT = { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: 'https://hashscan.io/testnet/topic/0.0.1' }
const REVEAL = {
  plan: { asset: 'ETH', cmp: 'lt' as const, threshold: '3400.00', deadline: DEADLINE, text: CLAIM },
  salt: 'abc',
  ref: COMMIT,
}
const QUOTE = { price: '3380.12', quoteId: 'q', ref: COMMIT }

function fortune(over: Partial<Fortune>): Fortune {
  return { id: 'f-1a2b3c4d', state: 'sealed', deadline: DEADLINE, commit: COMMIT, reveal: null, outcome: null, ...over }
}

describe('ogCopy', () => {
  it('keeps the claim out of a sealed fortune', () => {
    const copy = ogCopy(fortune({ reveal: REVEAL }))
    expect(JSON.stringify(copy)).not.toContain(CLAIM)
    expect(JSON.stringify(copy)).not.toContain('3400')
    expect(copy.headline).toBe('Sealed fortune')
    expect(copy.detail).toContain('Dec 2026')
  })

  it('shows the claim and the call once revealed', () => {
    const hit = ogCopy(fortune({ state: 'revealed', reveal: REVEAL, outcome: { hit: true, price: '3380.12', closeQuote: QUOTE, ref: COMMIT } }))
    expect(hit).toMatchObject({ headline: 'Called it', detail: CLAIM })
    const miss = ogCopy(fortune({ state: 'revealed', reveal: REVEAL, outcome: { hit: false, price: '3500.00', closeQuote: QUOTE, ref: COMMIT } }))
    expect(miss.headline).toBe('Wrong')
  })

  it('shows no verdict for a revealed fortune without a scored outcome', () => {
    for (const outcome of [null, { hit: null, price: null, closeQuote: null, ref: null } as unknown as Fortune['outcome']]) {
      const copy = ogCopy(fortune({ state: 'revealed', reveal: REVEAL, outcome }))
      expect(copy).toMatchObject({ headline: 'Revealed, no result yet', detail: CLAIM })
    }
  })

  it('says so when the fortune was never revealed', () => {
    expect(ogCopy(fortune({ state: 'void' })).headline).toBe('No reveal in time')
  })
})

describe('copyText', () => {
  it('writes the given string once', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined)
    await copyText('https://example.test/share/f/f-1a2b3c4d', { writeText })
    expect(writeText).toHaveBeenCalledTimes(1)
    expect(writeText).toHaveBeenCalledWith('https://example.test/share/f/f-1a2b3c4d')
  })

  it('rejects when the clipboard refuses', async () => {
    const writeText = vi.fn().mockRejectedValue(new Error('denied'))
    await expect(copyText('x', { writeText })).rejects.toThrow('denied')
  })
})

describe('helpers', () => {
  it('accepts only https links', () => {
    expect(safeUrl('https://hashscan.io/x')).toBe('https://hashscan.io/x')
    expect(safeUrl('javascript:alert(1)')).toBeNull()
    expect(safeUrl('http://hashscan.io/x')).toBeNull()
  })

  it('formats the countdown and never goes negative', () => {
    expect(countdown(61_000)).toBe('1:01')
    expect(countdown(3_600_000)).toBe('1:00:00')
    expect(countdown(86_400_000)).toBe('24:00:00')
    expect(countdown(-5_000)).toBe('0:00')
  })

  it('builds the origin from the host header only when it is a plain host', () => {
    expect(siteOrigin('example.test:8080', 'https')).toBe('https://example.test:8080')
    expect(siteOrigin('evil.test/@x', 'http')).toBe('http://localhost:3000')
    expect(siteOrigin(null, null)).toBe('http://localhost:3000')
  })
})
