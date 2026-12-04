import type { Dir, Outcome } from './types.js'

export function moveBps(open: string, close: string): number {
  throw new Error('not implemented')
}

export function isFlat(move: number): boolean {
  throw new Error('not implemented')
}

export function sideCorrect(dir: Dir, move: number): boolean {
  throw new Error('not implemented')
}

export function brierScore(pUp: number, move: number): number {
  throw new Error('not implemented')
}

export function outcomeFor(playerCorrect: boolean, ghostCorrect: boolean): Outcome {
  throw new Error('not implemented')
}

export function evaluateClaim(cmp: 'lt' | 'gt', threshold: string, price: string): boolean {
  throw new Error('not implemented')
}
