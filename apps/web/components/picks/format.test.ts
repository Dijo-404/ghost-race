import { describe, expect, it } from 'vitest'
import { hbarText, NO_DATA, outcomeOf, refundHref, utcText } from './format'

describe('hbarText', () => {
  it.each([
    ['50000000', '0.5 HBAR'],
    ['0', '0 HBAR'],
    ['100000001', '1.00000001 HBAR'],
    ['200000000', '2 HBAR'],
  ])('turns %s tinybar into %s', (tinybar, text) => {
    expect(hbarText(tinybar)).toBe(text)
  })

  it.each(['', '-5', '0.5', 'abc'])('shows "No data yet" for %j', (bad) => {
    expect(hbarText(bad)).toBe(NO_DATA)
  })
})

describe('utcText', () => {
  it('formats an ISO time in UTC to the minute', () => {
    expect(utcText('2026-12-05T10:05:12Z')).toBe('2026-12-05 10:05 UTC')
  })

  it('says the time was not recorded when it is null, and no data for garbage', () => {
    expect(utcText(null)).toBe('Not recorded')
    expect(utcText('not a time')).toBe(NO_DATA)
  })
})

describe('outcomeOf', () => {
  it('gives an unscored pick an awaiting label, not a result', () => {
    expect(outcomeOf(null)).toEqual({ label: 'Awaiting result', tone: 'muted' })
  })

  it('maps wins to win tone and losses to fail tone', () => {
    expect(outcomeOf('player_beats_ghost')).toEqual({ label: 'Won', tone: 'win' })
    expect(outcomeOf('ghost_wins')).toEqual({ label: 'Lost', tone: 'fail' })
  })
})

describe('refundHref', () => {
  it('links a refund transaction to HashScan', () => {
    expect(refundHref('0.0.7000@1764928960.000000000')).toBe(
      'https://hashscan.io/testnet/transaction/0.0.7000-1764928960-000000000',
    )
  })

  it('returns null for no refund and for a value that is not a transaction ID', () => {
    expect(refundHref(null)).toBeNull()
    expect(refundHref('https://example.com/tx')).toBeNull()
  })
})
