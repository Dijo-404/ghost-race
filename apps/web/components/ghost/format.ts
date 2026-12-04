export type GhostRecord = {
  w: number
  l: number
  t: number
  n: number
  brier: number | null
  fortuneHit: string
  updated: string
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
  if (![w, l, t, n].every((v) => Number.isInteger(v))) return null
  if (brier !== null && typeof brier !== 'number') return null
  if (typeof fortuneHit !== 'string' || typeof updated !== 'string') return null
  return { w, l, t, n, brier, fortuneHit, updated } as GhostRecord
}

export function smallSampleNote(n: number): string | null {
  return n < 30 ? 'Under 30 rounds proves nothing about long-run skill.' : null
}

export function fortuneParts(hit: string): { hit: number; n: number } | null {
  const m = /^(\d+)\/(\d+)$/.exec(hit)
  return m ? { hit: Number(m[1]), n: Number(m[2]) } : null
}
