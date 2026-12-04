import { describe, expect, it } from 'vitest'
import { tamperSalt } from './tamper'

const SALT = 'a71e0c5d93b24f68e1d7c3a95b02f84d6e19a7c30b5d82f4e6a1c9d70b3e5f28'

describe('tamperSalt', () => {
  it('keeps the salt length', () => {
    expect(tamperSalt(SALT)).toHaveLength(SALT.length)
  })

  it('differs from the salt at exactly one index', () => {
    const tampered = tamperSalt(SALT)
    const diffs = [...SALT].flatMap((c, i) => (c === tampered[i] ? [] : [i]))
    expect(diffs).toEqual([0])
  })

  it('is deterministic', () => {
    expect(tamperSalt(SALT)).toBe(tamperSalt(SALT))
  })

  it('changes a salt that starts with 0', () => {
    const zero = '0' + SALT.slice(1)
    expect(tamperSalt(zero)).not.toBe(zero)
    expect(tamperSalt(zero)[0]).toBe('1')
  })

  it('rejects an empty salt', () => {
    expect(() => tamperSalt('')).toThrow(RangeError)
  })
})
