import { describe, expect, it } from 'vitest'
import { brierScore, evaluateClaim, isFlat, moveBps, outcomeFor, outcomeUp, priceOf, sideCorrect } from './score.js'

describe('moveBps', () => {
  it('computes signed bps from decimal strings', () => {
    expect(moveBps('3412.55', '3408.40')).toBe(-12)
    expect(moveBps('3408.40', '3412.55')).toBe(12)
  })

  it('rounds half away from zero, not Math.round', () => {
    expect(moveBps('10000', '10003.4')).toBe(3)
    expect(moveBps('10000', '10003.5')).toBe(4)
    expect(moveBps('10000', '9996.5')).toBe(-4)
    expect(moveBps('10000', '9996.6')).toBe(-3)
  })

  it('is exact where floats drift', () => {
    expect(moveBps('0.1', '0.10004')).toBe(4)
    expect(moveBps('0.1', '0.10000001')).toBe(0)
    expect(moveBps('1000000000000000000000', '1000000000000000000001')).toBe(0)
  })

  it('throws on non-decimal input or non-positive open', () => {
    expect(() => moveBps('0', '1')).toThrow()
    expect(() => moveBps('abc', '1')).toThrow()
    expect(() => moveBps('-1', '1')).toThrow()
    expect(() => moveBps('1', 'abc')).toThrow()
    expect(() => moveBps('1e3', '1')).toThrow()
    expect(() => moveBps('1.', '1')).toThrow()
  })
})

describe('flat band', () => {
  it('treats ±3 bps as flat and ±4 as not', () => {
    expect(moveBps('10000.00', '10003.00')).toBe(3)
    expect(moveBps('10000.00', '9997.00')).toBe(-3)
    expect(moveBps('10000.00', '10004.00')).toBe(4)
    expect(moveBps('10000.00', '9996.00')).toBe(-4)
    expect(isFlat(3)).toBe(true)
    expect(isFlat(-3)).toBe(true)
    expect(isFlat(4)).toBe(false)
    expect(isFlat(-4)).toBe(false)
  })

  it('counts flat and down moves as outcome zero', () => {
    expect(outcomeUp(3)).toBe(0)
    expect(outcomeUp(4)).toBe(1)
    expect(outcomeUp(-3)).toBe(0)
    expect(outcomeUp(-4)).toBe(0)
  })
})

describe('sideCorrect', () => {
  it('matches direction to sign outside the band', () => {
    expect(sideCorrect('UP', 4)).toBe(true)
    expect(sideCorrect('UP', -4)).toBe(false)
    expect(sideCorrect('DOWN', -4)).toBe(true)
    expect(sideCorrect('DOWN', 4)).toBe(false)
  })

  it('makes UP and DOWN wrong on a flat move', () => {
    expect(sideCorrect('UP', 2)).toBe(false)
    expect(sideCorrect('DOWN', 2)).toBe(false)
    expect(sideCorrect('FLAT', 2)).toBe(true)
    expect(sideCorrect('FLAT', 4)).toBe(false)
    expect(sideCorrect('UP', 3)).toBe(false)
    expect(sideCorrect('DOWN', -3)).toBe(false)
  })
})

describe('brierScore', () => {
  it('uses outcomeUp and does not round', () => {
    expect(brierScore(0.6, 2)).toBeCloseTo(0.36, 12)
    expect(brierScore(0.38, -12)).toBeCloseTo(0.1444, 12)
    expect(brierScore(0.55, 10)).toBeCloseTo(0.2025, 12)
    expect(brierScore(0.45, 10)).toBeCloseTo(0.3025, 12)
  })
})

describe('outcomeFor', () => {
  it('maps the four contract rows', () => {
    expect(outcomeFor(true, false)).toBe('player_beats_ghost')
    expect(outcomeFor(true, true)).toBe('tie')
    expect(outcomeFor(false, true)).toBe('ghost_wins')
    expect(outcomeFor(false, false)).toBe('both_lose')
  })
})

describe('evaluateClaim', () => {
  it('compares decimal strings strictly', () => {
    expect(evaluateClaim('lt', '3400.00', '3380.12')).toBe(true)
    expect(evaluateClaim('gt', '3400.00', '3380.12')).toBe(false)
    expect(evaluateClaim('gt', '3400', '3400.01')).toBe(true)
    expect(evaluateClaim('lt', '9007199254740993', '9007199254740992.5')).toBe(true)
  })

  it('is false for equal values in both directions', () => {
    expect(evaluateClaim('lt', '3400.00', '3400')).toBe(false)
    expect(evaluateClaim('gt', '3400.00', '3400')).toBe(false)
  })

  it('throws on bad input', () => {
    expect(() => evaluateClaim('lt', 'x', '1')).toThrow()
    expect(() => evaluateClaim('lt', '1', '')).toThrow()
  })
})

describe('priceOf', () => {
  it('gives exact decimal prices with trailing zeros stripped', () => {
    expect(priceOf('1000000000000000000', '3412550000')).toBe('3412.55')
    expect(priceOf('1000000000000000000', '3412000000')).toBe('3412')
    expect(priceOf('1000000000000000000', '9007199254740993')).toBe('9007199254.740993')
  })

  it('keeps values above 2^53 exact', () => {
    expect(priceOf('1000000000000000000', '9007199254740993000')).toBe('9007199254740.993')
    expect(priceOf('1000000000000000000', '0')).toBe('0')
    expect(priceOf('1000000000000000000', '1')).toBe('0.000001')
  })

  it('throws when the price is not exact within 12 decimals', () => {
    expect(() => priceOf('3', '1')).toThrow()
    expect(() => priceOf('1000000000000000000000000000000', '1')).toThrow()
  })

  it('throws on invalid amounts', () => {
    expect(() => priceOf('0', '1')).toThrow()
    expect(() => priceOf('-1', '1')).toThrow()
    expect(() => priceOf('1e18', '1')).toThrow()
    expect(() => priceOf('1000000000000000000', '1.5')).toThrow()
  })
})
