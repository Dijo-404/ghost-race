import { describe, expect, it } from 'vitest'
import type { HcsRef } from '@/lib/api.types'
import { buildTimeline, clock, consensusMs, priceLine, seek, visibleCount, type ReplayInput } from './timeline'

const ref = (ts: string, seq = 1): HcsRef => ({
  topicId: '0.0.2',
  sequence: seq,
  consensusTimestamp: ts,
  url: 'https://hashscan.io/testnet/topic/0.0.2',
})

const ONE_ETH = '1000000000000000000'

function race(over: Partial<ReplayInput> = {}): ReplayInput {
  return {
    commit: ref('1000.000000000', 1),
    openQuote: { amountIn: ONE_ETH, amountOut: '3412550000', ref: ref('1010.000000000', 2) },
    closeQuote: { amountIn: ONE_ETH, amountOut: '3408400000', ref: ref('1300.000000000', 5) },
    picks: [ref('1020.500000000', 3)],
    reveal: ref('1310.000000000', 6),
    result: { status: 'ok', ghostDir: 'DOWN', ref: ref('1320.000000000', 7) },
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
    const events = buildTimeline(race({ picks: [ref('0500.000000000')] }))
    const times = events.map((e) => e.atMs)
    expect(times).toEqual([...times].sort((a, b) => a - b))
    expect(events[0]?.kind).toBe('pick')
  })

  it('shows the seven events of a finished race in order', () => {
    const events = buildTimeline(race({ picks: [ref('1020.500000000')] }))
    expect(events.map((e) => e.kind)).toEqual(['seal', 'open', 'pick', 'close', 'reveal', 'result'])
  })

  it('shows no direction before the reveal', () => {
    const events = buildTimeline(race())
    const revealAt = events.find((e) => e.kind === 'reveal')?.atMs ?? Infinity
    for (const e of events.filter((x) => x.atMs < revealAt)) {
      expect(e.label).not.toMatch(/UP|DOWN|FLAT/)
    }
  })

  it('does not show a direction on a result published before the reveal', () => {
    const early = race({ result: { status: 'ok', ghostDir: 'FLAT', ref: ref('1100.000000000', 8) } })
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

  it('labels quotes with their exact price', () => {
    const labels = buildTimeline(race()).filter((e) => e.kind === 'open' || e.kind === 'close').map((e) => e.label)
    expect(labels).toEqual(['Open quote 3412.55', 'Close quote 3408.4'])
  })
})

describe('priceLine and visibleCount', () => {
  it('takes the open and close quotes as the race line, as exact decimal strings', () => {
    expect(priceLine(race())).toEqual({ from: '3412.55', to: '3408.4', openAtMs: 1010000, closeAtMs: 1300000 })
  })

  it('keeps every digit of an amount beyond double precision', () => {
    const big = race({ openQuote: { amountIn: ONE_ETH, amountOut: '123456789012345678901', ref: ref('1010.000000000', 2) } })
    expect(priceLine(big)?.from).toBe('123456789012345.678901')
  })

  it('has no race line when a quote is missing', () => {
    expect(priceLine(race({ closeQuote: null }))).toBeNull()
  })

  it('has no race line and no price for a malformed quote amount', () => {
    const decimal = race({ openQuote: { amountIn: ONE_ETH, amountOut: '3412.55', ref: ref('1.0') } })
    expect(priceLine(decimal)).toBeNull()
    expect(buildTimeline(decimal).find((e) => e.kind === 'open')?.label).toBe('Open quote unavailable')
    const zeroIn = race({ closeQuote: { amountIn: '0', amountOut: '3408400000', ref: ref('1300.0') } })
    expect(priceLine(zeroIn)).toBeNull()
  })

  it('counts the events visible at a time', () => {
    const events = buildTimeline(race())
    expect(visibleCount(events, 0)).toBe(0)
    expect(visibleCount(events, 1010000)).toBe(2)
    expect(visibleCount(events, Number.MAX_SAFE_INTEGER)).toBe(events.length)
  })
})

describe('seek and clock', () => {
  it('moves the position by a step and stops at both ends', () => {
    expect(seek(5000, 1000, 60000)).toBe(6000)
    expect(seek(5000, -1000, 60000)).toBe(4000)
    expect(seek(500, -1000, 60000)).toBe(0)
    expect(seek(59500, 1000, 60000)).toBe(60000)
  })

  it('formats milliseconds as minutes and seconds', () => {
    expect(clock(0)).toBe('0:00')
    expect(clock(65400)).toBe('1:05')
    expect(clock(600000)).toBe('10:00')
  })
})
