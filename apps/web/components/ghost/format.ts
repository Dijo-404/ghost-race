export function smallSampleNote(n: number): string | null {
  return n < 30 ? 'Under 30 rounds proves nothing about long-run skill.' : null
}

export function calibrationSummary(bins: { bin: string; upRate: number | null; n: number }[]): string {
  return bins
    .map((b) => (b.upRate === null || b.n === 0 ? `${b.bin}: No data yet, n ${b.n}` : `${b.bin}: ${Math.round(b.upRate * 100)}% UP, n ${b.n}`))
    .join('. ')
}
