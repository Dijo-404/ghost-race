import { describe, expect, it } from 'vitest'
import { fortuneParts, parseRecord, smallSampleNote } from './format'

const VALID = '{"w":2,"l":2,"t":1,"n":5,"brier":0.234,"fortuneHit":"7/11","updated":"2026-12-05T10:45:00Z"}'

describe('smallSampleNote', () => {
  it('returns the note under 30 rounds and null from 30', () => {
    expect(smallSampleNote(29)).toBe('Under 30 rounds proves nothing about long-run skill.')
    expect(smallSampleNote(30)).toBeNull()
  })
})

describe('parseRecord', () => {
  it('returns null for invalid JSON', () => {
    expect(parseRecord('not json')).toBeNull()
  })

  it('returns null when w, t, fortuneHit or updated is missing', () => {
    expect(parseRecord('{"l":1,"t":0,"n":1}')).toBeNull()
    expect(parseRecord(VALID.replace('"fortuneHit":"7/11",', ''))).toBeNull()
  })

  it('returns null for wrong types', () => {
    expect(parseRecord(VALID.replace('"n":5', '"n":"5"'))).toBeNull()
    expect(parseRecord(VALID.replace('"brier":0.234', '"brier":"0.2"'))).toBeNull()
    expect(parseRecord('null')).toBeNull()
  })

  it('accepts a null brier and returns the record fields', () => {
    expect(parseRecord(VALID.replace('0.234', 'null'))?.brier).toBeNull()
    expect(parseRecord(VALID)).toMatchObject({ w: 2, l: 2, t: 1, n: 5, brier: 0.234, fortuneHit: '7/11' })
  })
})

describe('fortuneParts', () => {
  it('splits hits from n and rejects other shapes', () => {
    expect(fortuneParts('7/11')).toEqual({ hit: 7, n: 11 })
    expect(fortuneParts('seven')).toBeNull()
  })
})
