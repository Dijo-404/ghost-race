import type { Round } from '../../lib/api.types'

export type Evidence = 'verified' | 'not-measured' | 'swap-skipped'

export const EVIDENCE_LABEL: Record<Evidence, string> = {
  verified: 'Verified',
  'not-measured': 'Not measured',
  'swap-skipped': 'Swap skipped',
}

// Verified means the commit, reveal and scored result are all on record; the six checks run on the Verify page.
export function moveEvidence(round: Round): Evidence {
  const scored = round.result?.status === 'ok' && round.commit !== null && round.reveal !== null
  return scored ? 'verified' : 'not-measured'
}

export function swapEvidence(round: Round): Evidence | null {
  if (!round.reveal) return null
  return round.swap?.tx ? null : 'swap-skipped'
}
