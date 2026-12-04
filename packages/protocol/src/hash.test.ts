import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { canonicalize, commitmentOf, generateSalt } from './hash.js'
import type { Plan } from './types.js'

const doc = JSON.parse(readFileSync(new URL('../../../docs/test-vectors.json', import.meta.url), 'utf8')) as {
  vectors: { name: string; plan: Plan; salt: string; canonical: string; commitment: string }[]
  negative: { name: string; plan: Plan; salt: string; claimedCommitment: string }[]
}

const race: Plan = { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 }
const raceVector = doc.vectors.find((v) => v.name === 'race-down')!

describe('canonicalize', () => {
  it.each(doc.vectors.map((v) => [v.name, v] as const))('%s matches the canonical vector', (_, v) => {
    expect(canonicalize(v.plan)).toBe(v.canonical)
  })

  it('sorts keys and prints integer-valued floats as integers', () => {
    expect(canonicalize({ dir: 'FLAT', pUp: 0.5, sizeUsd: 0.0, maxSlipBps: 50.0 })).toBe(
      '{"dir":"FLAT","maxSlipBps":50,"pUp":0.5,"sizeUsd":0}',
    )
    expect(canonicalize(race)).toBe('{"dir":"DOWN","maxSlipBps":50,"pUp":0.38,"sizeUsd":5}')
  })

  it('prints decimals with up to 4 places', () => {
    expect(canonicalize({ dir: 'UP', pUp: 0.0125, sizeUsd: 0.0001, maxSlipBps: 1 })).toContain('"pUp":0.0125')
    expect(canonicalize({ dir: 'UP', pUp: 0.0125, sizeUsd: 0.0001, maxSlipBps: 1 })).toContain('"sizeUsd":0.0001')
  })

  it.each([
    ['0.00001', 0.00001],
    ['1e15', 1e15],
    ['NaN', NaN],
    ['Infinity', Infinity],
    ['-Infinity', -Infinity],
    ['1.23456', 1.23456],
    ['1e-7', 1e-7],
  ])('throws RangeError for %s', (_, value) => {
    expect(() => canonicalize({ dir: 'UP', pUp: value, sizeUsd: 1, maxSlipBps: 1 })).toThrow(RangeError)
  })

  it('accepts magnitudes just below 1e15', () => {
    expect(canonicalize({ dir: 'UP', pUp: 999999999999999, sizeUsd: 1, maxSlipBps: 1 })).toContain(
      '"pUp":999999999999999',
    )
  })

  it('escapes strings like JSON.stringify', () => {
    const fortune = doc.vectors.find((v) => v.name === 'fortune-unicode')!
    expect(canonicalize(fortune.plan)).toBe(fortune.canonical)
    expect(canonicalize({ asset: 'a"\\\n\u0001', cmp: 'gt', threshold: '', deadline: '', text: '' } as Plan)).toContain(
      '"asset":"a\\"\\\\\\n\\u0001"',
    )
  })
})

describe('generateSalt', () => {
  it('returns 64 lowercase hex characters', () => {
    expect(generateSalt()).toMatch(/^[0-9a-f]{64}$/)
  })

  it('returns distinct values', () => {
    expect(new Set(Array.from({ length: 100 }, generateSalt)).size).toBe(100)
  })
})

describe('commitmentOf', () => {
  it.each(doc.vectors.map((v) => [v.name, v] as const))('%s matches the commitment vector', async (_, v) => {
    expect(await commitmentOf(v.plan, v.salt)).toBe(v.commitment)
  })

  it.each(doc.negative.map((n) => [n.name, n] as const))('%s does not match the claimed commitment', async (_, n) => {
    expect(await commitmentOf(n.plan, n.salt)).not.toBe(n.claimedCommitment)
  })

  it('hashes the salt exactly as given', async () => {
    expect(await commitmentOf(race, ` ${raceVector.salt}`)).not.toBe(raceVector.commitment)
    expect(await commitmentOf(race, raceVector.salt.toUpperCase())).not.toBe(raceVector.commitment)
  })

  it('changes when the plan changes by one field', async () => {
    expect(await commitmentOf({ ...race, dir: 'UP' }, raceVector.salt)).not.toBe(raceVector.commitment)
  })
})
