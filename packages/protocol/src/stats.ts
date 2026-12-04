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

const LOSS_VOIDS: VoidReason[] = ['duplicate_commit', 'missing_reveal']

export function computeRecord(rounds: RoundStat[]): GhostRecord {
  let w = 0
  let l = 0
  let t = 0
  let briers = 0
  let scored = 0
  for (const r of rounds) {
    if (r.status === 'void') {
      if (LOSS_VOIDS.includes(r.reason)) l++
      continue
    }
    if (!r.ghostCorrect) l++
    else if (r.ghostDir === 'FLAT') t++
    else w++
    briers += r.brier
    scored++
  }
  const brier = scored === 0 ? null : Math.round((briers / scored) * 1000) / 1000
  return { w, l, t, n: w + l + t, brier }
}

const binIndex = (pUp: number) => Math.min(9, Math.floor(Math.round(pUp * 10000) / 1000))

export function calibrationBins(samples: CalibrationSample[]): CalibrationBin[] {
  return Array.from({ length: 10 }, (_, i) => {
    const inBin = samples.filter((s) => binIndex(s.pUp) === i)
    const up = inBin.filter((s) => s.outcomeUp).length
    return {
      bin: `${(i / 10).toFixed(2)}-${((i + 1) / 10).toFixed(2)}`,
      n: inBin.length,
      upRate: inBin.length === 0 ? null : up / inBin.length,
    }
  })
}

export function computeFortuneRecord(hits: boolean[]): { hit: number; n: number } {
  return { hit: hits.filter(Boolean).length, n: hits.length }
}
