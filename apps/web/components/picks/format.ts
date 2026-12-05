import type { PickOutcome } from '../../lib/picks'
import { hashscanTx } from '../../lib/links'

const TINYBAR = /^\d+$/
const TINYBAR_PER_HBAR = 100_000_000n

export const NO_DATA = 'No data yet'

export function hbarText(tinybar: string): string {
  if (!TINYBAR.test(tinybar)) return NO_DATA
  const abs = BigInt(tinybar)
  const whole = abs / TINYBAR_PER_HBAR
  const frac = (abs % TINYBAR_PER_HBAR).toString().padStart(8, '0').replace(/0+$/, '')
  return `${whole}${frac ? `.${frac}` : ''} HBAR`
}

export function utcText(iso: string | null): string {
  if (iso === null) return 'Not recorded'
  const time = Date.parse(iso)
  if (Number.isNaN(time)) return NO_DATA
  return `${new Date(time).toISOString().slice(0, 16).replace('T', ' ')} UTC`
}

export type Tone = 'win' | 'fail' | 'muted'

const OUTCOMES: Record<PickOutcome | 'pending', { label: string; tone: Tone }> = {
  player_beats_ghost: { label: 'Won', tone: 'win' },
  ghost_wins: { label: 'Lost', tone: 'fail' },
  tie: { label: 'Tie', tone: 'muted' },
  both_lose: { label: 'Both lost', tone: 'muted' },
  void: { label: 'Void', tone: 'muted' },
  late: { label: 'Late', tone: 'muted' },
  pending: { label: 'Awaiting result', tone: 'muted' },
}

export function outcomeOf(outcome: PickOutcome | null): { label: string; tone: Tone } {
  return OUTCOMES[outcome ?? 'pending']
}

export function refundHref(refundTx: string | null): string | null {
  if (refundTx === null) return null
  try {
    return hashscanTx(refundTx)
  } catch {
    return null
  }
}
