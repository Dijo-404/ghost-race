import { describe, expect, it } from 'vitest'
import { clockOffset, countdownParts, hbarFromTinybar, sealedAgo } from './format'

describe('countdownParts', () => {
  it('shows zero at the target and rounds partial seconds up', () => {
    expect(countdownParts(0)).toEqual({ minutes: 0, seconds: 0 })
    expect(countdownParts(-5000)).toEqual({ minutes: 0, seconds: 0 })
    expect(countdownParts(1)).toEqual({ minutes: 0, seconds: 1 })
  })

  it('splits minutes and seconds', () => {
    expect(countdownParts(61000)).toEqual({ minutes: 1, seconds: 1 })
    expect(countdownParts(300_000)).toEqual({ minutes: 5, seconds: 0 })
  })

  it('returns null for a time that is not a number', () => {
    expect(countdownParts(Number.NaN)).toBeNull()
  })
})

describe('hbarFromTinybar', () => {
  it('converts tinybar to HBAR without rounding', () => {
    expect(hbarFromTinybar('50000000')).toBe('0.5 HBAR')
    expect(hbarFromTinybar('100000000')).toBe('1 HBAR')
    expect(hbarFromTinybar('1')).toBe('0.00000001 HBAR')
    expect(hbarFromTinybar('0')).toBe('0 HBAR')
  })

  it('refuses a value that is not a whole tinybar amount', () => {
    expect(hbarFromTinybar('0.5')).toBe('Fee unavailable')
    expect(hbarFromTinybar('-1')).toBe('Fee unavailable')
    expect(hbarFromTinybar('')).toBe('Fee unavailable')
  })
})

describe('sealedAgo', () => {
  it('reports the age of the seal against server time', () => {
    const serverNow = Date.parse('2026-12-05T10:00:00Z')
    const sealed = `${Date.parse('2026-12-05T10:00:00Z') / 1000 - 72}.000000000`
    expect(sealedAgo(sealed, serverNow)).toBe('1:12')
  })

  it('never shows a negative age', () => {
    expect(sealedAgo('2000000000.000000000', 1000)).toBe('0:00')
  })

  it('refuses a malformed timestamp', () => {
    expect(sealedAgo('abc', 1000)).toBe('--:--')
  })
})

describe('clockOffset', () => {
  it('returns server time minus device time', () => {
    expect(clockOffset('2026-12-05T10:00:10Z', Date.parse('2026-12-05T10:00:00Z'))).toBe(10_000)
    expect(clockOffset('2026-12-05T10:00:00Z', Date.parse('2026-12-05T10:00:05Z'))).toBe(-5000)
  })
})
