import { describe, expect, it } from 'vitest'
import type { CurrentRound } from '@/lib/api.types'
import { formatCountdown, roundPill, serverOffset } from './roundStatus'

const base: CurrentRound = {
  id: 'r-1',
  state: 'entry',
  opensAt: '2026-12-05T10:00:00Z',
  entryClosesAt: '2026-12-05T10:04:00Z',
  closesAt: '2026-12-05T10:05:00Z',
  entryFeeTinybar: '50000000',
  commit: null,
  openQuote: null,
  serverTime: '2026-12-05T10:01:00Z',
}
const at = Date.parse('2026-12-05T10:01:00Z')

describe('roundPill', () => {
  it('counts down to the entry close while entry is open', () => {
    expect(roundPill(base, at)).toEqual({ label: 'Entry open', tone: 'accent', countdown: 'closes in 03:00' })
  })

  it('counts down to the open while sealed and to the end while racing', () => {
    expect(roundPill({ ...base, state: 'sealed' }, at).countdown).toBe('opens in 00:00')
    expect(roundPill({ ...base, state: 'racing' }, at).countdown).toBe('ends in 04:00')
  })

  it('shows no countdown once the round is closed, revealed or void', () => {
    for (const state of ['closed', 'revealed', 'void'] as const) {
      expect(roundPill({ ...base, state }, at).countdown).toBeNull()
    }
  })

  it('marks a void round in the danger tone', () => {
    expect(roundPill({ ...base, state: 'void' }, at)).toMatchObject({ label: 'Void', tone: 'danger' })
  })

  it('omits the countdown before the first clock reading', () => {
    expect(roundPill(base, null).countdown).toBeNull()
  })
})

describe('formatCountdown and serverOffset', () => {
  it('formats minutes and seconds, adding hours only when needed', () => {
    expect(formatCountdown(65_000)).toBe('01:05')
    expect(formatCountdown(3_725_000)).toBe('1:02:05')
    expect(formatCountdown(-5_000)).toBe('00:00')
  })

  it('uses the server clock and falls back to zero for a bad timestamp', () => {
    expect(serverOffset('2026-12-05T10:01:00Z', at - 500)).toBe(500)
    expect(serverOffset('not a date', at)).toBe(0)
  })
})
