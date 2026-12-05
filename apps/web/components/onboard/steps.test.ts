import { describe, expect, it } from 'vitest'
import { RAIL, nextStep } from './steps'

const SESSION = { accountId: '0.0.1234' }

describe('nextStep', () => {
  it('starts at the account step for a fresh visitor', () => {
    expect(nextStep(null, false)).toBe('account')
  })

  it('skips to play when the player skipped', () => {
    expect(nextStep(null, true)).toBe('play')
  })

  it('goes to play when a wallet session exists', () => {
    expect(nextStep(SESSION, false)).toBe('play')
  })

  it('goes to play when both a session exists and the player skipped', () => {
    expect(nextStep(SESSION, true)).toBe('play')
  })
})

describe('RAIL', () => {
  it('lists the three steps in the order nextStep moves through them', () => {
    expect(RAIL.map((r) => r.step)).toEqual(['account', 'connect', 'play'])
  })
})
