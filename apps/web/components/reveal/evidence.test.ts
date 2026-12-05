import { describe, expect, it } from 'vitest'
import type { Round } from '../../lib/api.types'
import { moveEvidence, swapEvidence } from './evidence'

const REF = { topicId: '0.0.7001', sequence: 1, consensusTimestamp: '1.0', url: 'u' }

function round(over: Partial<Round> = {}): Round {
  return {
    id: 'r-1',
    state: 'revealed',
    opensAt: '2026-12-05T10:05:00Z',
    closesAt: '2026-12-05T10:10:00Z',
    commit: REF,
    openQuote: null,
    closeQuote: null,
    picks: [],
    reveal: { plan: { dir: 'UP', pUp: 0.6, sizeUsd: 5, maxSlipBps: 50 }, salt: 's', ref: REF },
    result: { status: 'ok', moveBps: 12, flat: false, ghostDir: 'UP', ghostCorrect: true, brier: 0.1, ref: REF },
    swap: null,
    ...over,
  }
}

describe('moveEvidence', () => {
  it('is verified only when commit, reveal and a scored result exist', () => {
    expect(moveEvidence(round())).toBe('verified')
  })

  it('is not measured without a scored result, a commit or a reveal', () => {
    expect(moveEvidence(round({ result: null }))).toBe('not-measured')
    expect(moveEvidence(round({ result: { status: 'void', reason: 'quote_unavailable', ref: REF } }))).toBe('not-measured')
    expect(moveEvidence(round({ commit: null }))).toBe('not-measured')
    expect(moveEvidence(round({ reveal: null }))).toBe('not-measured')
  })
})

describe('swapEvidence', () => {
  it('is skipped when the reveal exists and no swap transaction does', () => {
    expect(swapEvidence(round({ swap: { tx: null, error: 'quote_unavailable' } }))).toBe('swap-skipped')
    expect(swapEvidence(round({ swap: null }))).toBe('swap-skipped')
  })

  it('has no label before the reveal, or when a swap ran', () => {
    expect(swapEvidence(round({ reveal: null, swap: null }))).toBeNull()
    expect(swapEvidence(round({ swap: { tx: `0x${'ab'.repeat(32)}`, error: null } }))).toBeNull()
  })
})
