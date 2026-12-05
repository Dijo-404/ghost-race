import { describe, expect, it } from 'vitest'
import { RAIL, currentStep, entryNote } from './steps'

const SESSION = { accountId: '0.0.1234' }
const NOW = Date.parse('2026-12-05T10:00:00Z')
const round = (over: object = {}) => ({ state: 'sealed', opensAt: '2026-12-05T10:02:30Z', ...over })

describe('currentStep', () => {
  it('starts at connect for a fresh visitor', () => {
    expect(currentStep(null, false, null)).toBe('connect')
  })

  it('goes to fund once a wallet is connected', () => {
    expect(currentStep(SESSION, false, null)).toBe('fund')
  })

  it('stays on connect after Back from the funding step, even with a session', () => {
    expect(currentStep(SESSION, false, 'connect')).toBe('connect')
  })

  it('goes to play after the balance check passed', () => {
    expect(currentStep(SESSION, false, 'play')).toBe('play')
  })

  it('goes to play when the player skipped, with or without a session', () => {
    expect(currentStep(null, true, null)).toBe('play')
    expect(currentStep(SESSION, true, 'connect')).toBe('play')
  })

  it('drops back to connect when the wallet disconnects after the funding step', () => {
    expect(currentStep(null, false, 'play')).toBe('connect')
  })
})

describe('RAIL', () => {
  it('lists connect, funding and first pick in the order currentStep moves through them', () => {
    expect(RAIL.map((r) => r.step)).toEqual(['connect', 'fund', 'play'])
  })
})

describe('entryNote', () => {
  it('says the window is open during entry', () => {
    expect(entryNote(round({ state: 'entry' }), NOW)).toBe('An entry window is open now.')
  })

  it('counts down to the opening of a sealed round, using the server clock', () => {
    expect(entryNote(round(), NOW)).toBe('The next entry window opens in 2:30.')
  })

  it('counts down from the server clock, not the device clock', () => {
    expect(entryNote(round(), NOW + 30_000)).toBe('The next entry window opens in 2:00.')
  })

  it('never counts down past zero or for a round that has already started', () => {
    expect(entryNote(round({ opensAt: '2026-12-05T09:59:00Z' }), NOW)).toMatch(/^No entry window is open/)
    expect(entryNote(round({ state: 'racing' }), NOW)).toMatch(/^No entry window is open/)
  })

  it('says the round could not be loaded when there is no round', () => {
    expect(entryNote(null, NOW)).toMatch(/could not be loaded/)
  })
})
