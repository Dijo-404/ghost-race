import { describe, expect, it } from 'vitest'
import { FLAT_BAND_BPS } from './constants.js'
import { calibrationBins, computeFortuneRecord, computeRecord, type RoundStat } from './stats.js'

// Local copy of the score.ts rule (move_bps > FLAT_BAND_BPS) until outcomeUp lands in score.ts (#3).
const outcomeUp = (move: number) => move > FLAT_BAND_BPS

const ok = (ghostDir: 'UP' | 'DOWN' | 'FLAT', ghostCorrect: boolean, brier = 0.25): RoundStat => ({
  status: 'ok',
  ghostDir,
  ghostCorrect,
  brier,
})

describe('computeRecord', () => {
  it('counts w, l, t and n for a fixed six-round set', () => {
    const rounds: RoundStat[] = [
      ok('UP', true),
      ok('DOWN', false),
      ok('FLAT', true), // flat move, ghost called FLAT: t
      ok('FLAT', false), // move was not flat: l
      ok('UP', true),
      { status: 'void', reason: 'quote_unavailable' },
    ]
    expect(computeRecord(rounds)).toEqual({ w: 2, l: 2, t: 1, n: 5, brier: 0.25 })
  })

  it('adds ghost-loss voids to l and ignores other voids', () => {
    expect(computeRecord([{ status: 'void', reason: 'duplicate_commit' }])).toMatchObject({ l: 1, n: 1 })
    expect(computeRecord([{ status: 'void', reason: 'missing_reveal' }])).toMatchObject({ l: 1, n: 1 })
    for (const reason of ['quote_unavailable', 'ghost_paused'] as const) {
      expect(computeRecord([{ status: 'void', reason }])).toEqual({ w: 0, l: 0, t: 0, n: 0, brier: null })
    }
  })

  it('returns zero counts and null brier for no rounds', () => {
    expect(computeRecord([])).toEqual({ w: 0, l: 0, t: 0, n: 0, brier: null })
  })

  it('rounds the mean brier of ok rounds to 3 decimals', () => {
    const rounds: RoundStat[] = [ok('UP', true, 0.2), ok('UP', false, 0.25), ok('DOWN', true, 0.24348)]
    expect(computeRecord(rounds).brier).toBe(0.231)
  })

  it('excludes void rounds from the brier mean', () => {
    const rounds: RoundStat[] = [ok('UP', true, 0.1), { status: 'void', reason: 'duplicate_commit' }]
    expect(computeRecord(rounds).brier).toBe(0.1)
  })
})

describe('calibrationBins', () => {
  it('has 10 labelled bins with empty bins at n 0 and upRate null', () => {
    const bins = calibrationBins([])
    expect(bins).toHaveLength(10)
    expect(bins[0]).toEqual({ bin: '0.00-0.10', n: 0, upRate: null })
    expect(bins[9]).toEqual({ bin: '0.90-1.00', n: 0, upRate: null })
  })

  it('places pUp 0.5 in 0.50-0.60 and pUp 1 in 0.90-1.00', () => {
    const bins = calibrationBins([
      { pUp: 0.5, outcomeUp: true },
      { pUp: 1, outcomeUp: false },
    ])
    expect(bins[5]).toEqual({ bin: '0.50-0.60', n: 1, upRate: 1 })
    expect(bins[9]).toEqual({ bin: '0.90-1.00', n: 1, upRate: 0 })
    expect(bins.reduce((sum, b) => sum + b.n, 0)).toBe(2)
  })

  it('computes upRate as the share of outcomeUp per bin', () => {
    const samples = [0.42, 0.45, 0.48].map((pUp, i) => ({ pUp, outcomeUp: outcomeUp(i === 0 ? 4 : 0) }))
    const bins = calibrationBins(samples)
    expect(bins[4]).toEqual({ bin: '0.40-0.50', n: 3, upRate: 1 / 3 })
  })
})

describe('outcomeUp rule', () => {
  it('treats a 2 bps move as not UP and a 4 bps move as UP', () => {
    expect(outcomeUp(2)).toBe(false)
    expect(outcomeUp(4)).toBe(true)
  })
})

describe('computeFortuneRecord', () => {
  it('counts hits and total', () => {
    expect(computeFortuneRecord([true, false, true])).toEqual({ hit: 2, n: 3 })
    expect(computeFortuneRecord([])).toEqual({ hit: 0, n: 0 })
  })
})
