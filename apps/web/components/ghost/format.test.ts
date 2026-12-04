import { describe, expect, it } from 'vitest'
import { smallSampleNote } from './format'

describe('smallSampleNote', () => {
  it('returns the note under 30 rounds and null from 30', () => {
    expect(smallSampleNote(29)).toBe('Under 30 rounds proves nothing about long-run skill.')
    expect(smallSampleNote(30)).toBeNull()
  })
})
