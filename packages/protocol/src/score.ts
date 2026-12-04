import { FLAT_BAND_BPS } from './constants.js'
import type { Dir, Outcome } from './types.js'

interface Dec {
  n: bigint
  scale: number
}

const DECIMAL = /^-?\d+(\.\d+)?$/

function parseDec(s: string): Dec {
  if (!DECIMAL.test(s)) throw new Error(`not a decimal string: ${s}`)
  const [int, frac = ''] = s.split('.')
  return { n: BigInt(int + frac), scale: frac.length }
}

function align(a: Dec, b: Dec): [bigint, bigint] {
  const s = Math.max(a.scale, b.scale)
  return [a.n * 10n ** BigInt(s - a.scale), b.n * 10n ** BigInt(s - b.scale)]
}

export function moveBps(open: string, close: string): number {
  const o = parseDec(open)
  const c = parseDec(close)
  if (o.n <= 0n) throw new Error(`open must be positive: ${open}`)
  const [on, cn] = align(o, c)
  const num = (cn - on) * 10_000n
  const den = on
  const abs = num < 0n ? -num : num
  let q = abs / den
  if (2n * (abs % den) >= den) q += 1n
  return Number(num < 0n ? -q : q)
}

export function isFlat(move: number): boolean {
  return Math.abs(move) <= FLAT_BAND_BPS
}

export function outcomeUp(move: number): 0 | 1 {
  return move > FLAT_BAND_BPS ? 1 : 0
}

export function sideCorrect(dir: Dir, move: number): boolean {
  if (dir === 'UP') return move > FLAT_BAND_BPS
  if (dir === 'DOWN') return move < -FLAT_BAND_BPS
  return isFlat(move)
}

export function brierScore(pUp: number, move: number): number {
  return (pUp - outcomeUp(move)) ** 2
}

export function outcomeFor(playerCorrect: boolean, ghostCorrect: boolean): Outcome {
  if (playerCorrect) return ghostCorrect ? 'tie' : 'player_beats_ghost'
  return ghostCorrect ? 'ghost_wins' : 'both_lose'
}

export function evaluateClaim(cmp: 'lt' | 'gt', threshold: string, price: string): boolean {
  const [p, t] = align(parseDec(price), parseDec(threshold))
  if (cmp === 'lt') return p < t
  if (cmp === 'gt') return p > t
  throw new Error(`unknown comparison: ${cmp}`)
}

const UINT = /^\d+$/

export function priceOf(amountIn: string, amountOut: string): string {
  if (!UINT.test(amountIn) || !UINT.test(amountOut)) throw new Error('amounts must be unsigned integer strings')
  const inN = BigInt(amountIn)
  if (inN === 0n) throw new Error('amountIn must be positive')
  const scaled = BigInt(amountOut) * 10n ** 24n
  if (scaled % inN !== 0n) throw new Error('price is not exact within 12 decimals')
  const digits = (scaled / inN).toString().padStart(13, '0')
  const int = digits.slice(0, -12)
  const frac = digits.slice(-12).replace(/0+$/, '')
  return frac ? `${int}.${frac}` : int
}
