import type { FortunePlan, Plan, RacePlan } from '@ghost/protocol/types'

export interface Case {
  name: string
  plan: Plan
  salt: string
  floats: boolean
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const HEX = '0123456789abcdef'
const SPECIAL_P = [0, 1, 0.0001, 0.9999]
const ASSETS = ['ETH', 'BTC', 'SOL', 'ARB']
const TEXT_PARTS = ['a', 'Z', '7', ' ', '\n', '\t', '"', '\\', 'é', '€', '🍪', '日', '\u0001', '’', '“']
const FIXED_TEXT = ['', 'plain', 'two\nlines', 'quote "x" and back\\slash', '日本語 🍪 ✓']
const DAY_BASE_MS = Date.UTC(2026, 11, 1)

export function generate(seed: number, count: number): Case[] {
  const rnd = mulberry32(seed)
  const int = (lo: number, hi: number): number => lo + Math.floor(rnd() * (hi - lo + 1))
  const pick = <T>(xs: readonly T[]): T => xs[int(0, xs.length - 1)] as T
  const shuffle = (entries: [string, unknown][]): [string, unknown][] => {
    for (let i = entries.length - 1; i > 0; i--) {
      const j = int(0, i)
      ;[entries[i], entries[j]] = [entries[j] as [string, unknown], entries[i] as [string, unknown]]
    }
    return entries
  }
  const salt = (): string => Array.from({ length: 64 }, () => HEX[int(0, 15)]).join('')

  const race = (): RacePlan => {
    const pUp = rnd() < 0.15 ? pick(SPECIAL_P) : int(0, 10000) / 10000
    const sizeUsd = rnd() < 0.3 ? int(0, 500) : int(1, 1000000) / 10000
    return Object.fromEntries(
      shuffle([
        ['dir', pick(['UP', 'DOWN', 'FLAT'] as const)],
        ['pUp', pUp],
        ['sizeUsd', sizeUsd],
        ['maxSlipBps', int(0, 100)],
      ]),
    ) as unknown as RacePlan
  }

  const fortune = (): FortunePlan => {
    const text = rnd() < 0.4 ? pick(FIXED_TEXT) : Array.from({ length: int(0, 24) }, () => pick(TEXT_PARTS)).join('')
    const deadline = new Date(DAY_BASE_MS + int(0, 90 * 86400) * 1000).toISOString().replace('.000Z', 'Z')
    const threshold = `${int(0, 99999)}.${String(int(0, 99)).padStart(2, '0')}`
    return Object.fromEntries(
      shuffle([
        ['asset', pick(ASSETS)],
        ['cmp', pick(['lt', 'gt'] as const)],
        ['threshold', threshold],
        ['deadline', deadline],
        ['text', text],
      ]),
    ) as unknown as FortunePlan
  }

  return Array.from({ length: count }, (_, i) => {
    const isRace = i % 2 === 0
    return {
      name: `gen-${i}-${isRace ? 'race' : 'fortune'}`,
      plan: isRace ? race() : fortune(),
      salt: salt(),
      floats: rnd() < 0.5,
    }
  })
}
