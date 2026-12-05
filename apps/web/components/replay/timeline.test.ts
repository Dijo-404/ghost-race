import { describe, expect, it } from 'vitest'
import type { HcsRef, Round } from '@/lib/api.types'
import { buildTimeline, consensusMs, priceLine, visibleCount } from './timeline'

const ref = (ts: string, seq = 1): HcsRef => ({
  topicId: '0.0.2',
  sequence: seq,
  consensusTimestamp: ts,
  url: 'https://hashscan.io/testnet/topic/0.0.2',
})

function race(over: Partial<Round> = {}): Round {
  return {
    id: 'r1',
    state: 'revealed',
    opensAt: '2026-12-05T10:00:00Z',
    closesAt: '2026-12-05T10:05:00Z',
    commit: ref('1000.000000000', 1),
    openQuote: { price: '3412.55', quoteId: 'q1', ref: ref('1010.000000000', 2) },
    closeQuote: { price: '3408.40', quoteId: 'q2', ref: ref('1300.000000000', 5) },
    picks: [{ player: '0.0.9', choice: 'UP', paymentTx: 'tx', ref: ref('1020.500000000', 3), outcome: null, refundTx: null }],
    reveal: { plan: { dir: 'DOWN', pUp: 0.4, sizeUsd: 10, maxSlipBps: 30 }, salt: 's', ref: ref('1310.000000000', 6) },
    result: {
      status: 'ok',
      moveBps: -12,
      flat: false,
      ghostDir: 'DOWN',
      ghostCorrect: true,
      brier: 0.36,
      ref: ref('1320.000000000', 7),
    },
    swap: null,
    ...over,
  }
}

describe('consensusMs', () => {
  it('reads seconds and nanoseconds into milliseconds', () => {
    expect(consensusMs('1000.250000000')).toBe(1000250)
    expect(consensusMs('1000')).toBe(1000000)
  })

  it('refuses a malformed timestamp', () => {
    expect(() => consensusMs('10x0.0')).toThrow(/timestamp/)
    expect(() => consensusMs('')).toThrow(/timestamp/)
  })
})

describe('buildTimeline', () => {
  it('sorts events by consensus time', () => {
    const pick = { player: '0.0.9', choice: 'UP' as const, paymentTx: 'tx', ref: ref('0500.000000000'), outcome: null, refundTx: null }
    const events = buildTimeline(race({ picks: [pick] }))
    const times = events.map((e) => e.atMs)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(events[0]?.kind).toBe('pick')
  })

  it('shows no direction before the reveal', () => {
    const events = buildTimeline(race())
    const revealAt = events.find((e) => e.kind === 'reveal')?.atMs ?? Infinity
    for (const e of events.filter((x) => x.atMs < revealAt)) {
      expect(e.label).not.toMatch(/UP|DOWN|FLAT/)
    }
  })

  it('does not show a direction on a result published before the reveal', () => {
    const early = race({
      result: { status: 'ok', moveBps: 0, flat: true, ghostDir: 'FLAT', ghostCorrect: false, brier: 0.5, ref: ref('1100.000000000', 8) },
    })
    const result = buildTimeline(early).find((e) => e.kind === 'result')!
    expect(result.label).toBe('Result published, direction hidden')
  })

  it('has no reveal event when reveal is null', () => {
    const events = buildTimeline(race({ reveal: null, result: null }))
    expect(events.some((e) => e.kind === 'reveal')).toBe(false)
    expect(events.map((e) => e.kind)).toEqual(['seal', 'open', 'pick', 'close'])
  })

  it('labels a void result with its reason and no direction', () => {
    const voided = race({
      reveal: null,
      result: { status: 'void', reason: 'quote_unavailable', ref: ref('1400.000000000', 9) },
    })
    const last = buildTimeline(voided).at(-1)!
    expect(last.kind).toBe('result')
    expect(last.label).toBe('Round void: quote_unavailable')
  })
})

describe('priceLine and visibleCount', () => {
  it('takes the open and close quotes as the race line', () => {
    expect(priceLine(race())).toEqual({ from: 3412.55, to: 3408.4, openAtMs: 1010000, closeAtMs: 1300000 })
  })

  it('has no race line when a quote is missing or not a number', () => {
    expect(priceLine(race({ closeQuote: null }))).toBeNull()
    expect(priceLine(race({ openQuote: { price: 'abc', quoteId: 'q', ref: ref('1.0') } }))).toBeNull()
  })

  it('counts the events visible at a time', () => {
    const events = buildTimeline(race())
    expect(visibleCount(events, 0)).toBe(0)
    expect(visibleCount(events, 1010000)).toBe(2)
    expect(visibleCount(events, Number.MAX_SAFE_INTEGER)).toBe(events.length)
  })
})
