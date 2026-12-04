import type { Dir, VoidReason } from './types.js'

export type RoundStat =
  | { status: 'ok'; ghostDir: Dir; ghostCorrect: boolean; brier: number }
  | { status: 'void'; reason: VoidReason }

export interface GhostRecord {
  w: number
  l: number
  t: number
  n: number
  brier: number | null
}

export interface CalibrationSample {
  pUp: number
  outcomeUp: boolean
}

export interface CalibrationBin {
  bin: string
  n: number
  upRate: number | null
}

export function computeRecord(rounds: RoundStat[]): GhostRecord {
  throw new Error('not implemented')
}

export function calibrationBins(samples: CalibrationSample[]): CalibrationBin[] {
  throw new Error('not implemented')
}

export function computeFortuneRecord(hits: boolean[]): { hit: number; n: number } {
  throw new Error('not implemented')
}
