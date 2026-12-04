import type { GhostRecord } from '../../lib/ens'

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

function isBrier(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && v >= 0 && v <= 1)
}

// The one set of record rules the profile renders by, applied to ENS and API records alike.
export function validRecord(r: GhostRecord): boolean {
  const fortune = fortuneParts(r.fortuneHit)
  return (
    isCount(r.w) && isCount(r.l) && isCount(r.t) && isCount(r.n) &&
    r.n === r.w + r.l + r.t &&
    isBrier(r.brier) &&
    fortune !== null && fortune.hit <= fortune.n
  )
}

export function parseRecord(json: string | null): GhostRecord | null {
  if (json === null) return null
  let raw: unknown
  try {
    raw = JSON.parse(json)
  } catch {
    return null
  }
  if (!raw || typeof raw !== 'object') return null
  const { w, l, t, n, brier, fortuneHit, updated } = raw as Record<string, unknown>
  if (!isCount(w) || !isCount(l) || !isCount(t) || !isCount(n)) return null
  if (!isBrier(brier) || typeof fortuneHit !== 'string' || typeof updated !== 'string') return null
  const record = { w, l, t, n, brier, fortuneHit, updated }
  return validRecord(record) ? record : null
}

export function smallSampleNote(n: number): string | null {
  return n < 30 ? 'Under 30 rounds proves nothing about long-run skill.' : null
}

export function fortuneParts(hit: string): { hit: number; n: number } | null {
  const m = /^(\d+)\/(\d+)$/.exec(hit)
  return m ? { hit: Number(m[1]), n: Number(m[2]) } : null
}
