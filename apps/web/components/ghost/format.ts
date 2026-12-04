export function smallSampleNote(n: number): string | null {
  return n < 30 ? 'Under 30 rounds proves nothing about long-run skill.' : null
}
