import { describe, expect, it } from 'vitest'
import { swipeChoice } from './swipe'

describe('swipeChoice', () => {
  it('maps up to UP, down to DOWN and left to SIT', () => {
    expect(swipeChoice(0, -80)).toBe('UP')
    expect(swipeChoice(0, 80)).toBe('DOWN')
    expect(swipeChoice(-80, 0)).toBe('SIT')
  })

  it('ignores a short movement and a right swipe', () => {
    expect(swipeChoice(0, -10)).toBeNull()
    expect(swipeChoice(80, 0)).toBeNull()
    expect(swipeChoice(0, 0)).toBeNull()
  })

  it('reads the dominant axis of a diagonal', () => {
    expect(swipeChoice(-50, -90)).toBe('UP')
    expect(swipeChoice(-90, -50)).toBe('SIT')
  })
})
