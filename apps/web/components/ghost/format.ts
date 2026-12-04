import type { GhostRecord } from '../../lib/ens'

function isCount(v: unknown): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= 0
}

function isBrier(v: unknown): v is number | null {
  return v === null || (typeof v === 'number' && v >= 0 && v <= 1)
}

// Same rules as lib/ens parseRecord, plus n = w + l + t from docs/contracts/api.md.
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
  if (n !== w + l + t) return null
  if (!isBrier(brier) || typeof updated !== 'string') return null
  const fortune = typeof fortuneHit === 'string' ? fortuneParts(fortuneHit) : null
  if (!fortune || fortune.hit > fortune.n) return null
  return { w, l, t, n, brier, fortuneHit: fortuneHit as string, updated }
}

export function smallSampleNote(n: number): string | null {
  return n < 30 ? 'Under 30 rounds proves nothing about long-run skill.' : null
}

export function fortuneParts(hit: string): { hit: number; n: number } | null {
  const m = /^(\d+)\/(\d+)$/.exec(hit)
  return m ? { hit: Number(m[1]), n: Number(m[2]) } : null
}
