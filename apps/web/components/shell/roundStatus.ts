import type { CurrentRound, RoundState } from '@/lib/api.types'
import type { Tone } from '@/components/ui/Badge'

export type RoundPill = { label: string; tone: Tone; countdown: string | null }

const LABEL: Record<RoundState, string> = {
  sealed: 'Sealed',
  entry: 'Entry open',
  racing: 'Racing',
  closed: 'Closed',
  revealed: 'Revealed',
  void: 'Void',
}

const TONE: Record<RoundState, Tone> = {
  sealed: 'neutral',
  entry: 'accent',
  racing: 'accent',
  closed: 'neutral',
  revealed: 'neutral',
  void: 'danger',
}

// The server clock is trusted over the browser clock, so the countdown survives a skewed laptop.
export function serverOffset(serverTime: string, localNowMs: number): number {
  const server = Date.parse(serverTime)
  return Number.isFinite(server) ? server - localNowMs : 0
}

export function formatCountdown(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  const pad = (n: number) => String(n).padStart(2, '0')
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`
}

function target(round: CurrentRound): { at: string; prefix: string } | null {
  if (round.state === 'sealed') return { at: round.opensAt, prefix: 'opens in' }
  if (round.state === 'entry') return { at: round.entryClosesAt, prefix: 'closes in' }
  if (round.state === 'racing') return { at: round.closesAt, prefix: 'ends in' }
  return null
}

export function roundPill(round: CurrentRound, nowMs: number | null): RoundPill {
  const next = target(round)
  let countdown: string | null = null
  if (next && nowMs !== null) {
    const ms = Date.parse(next.at) - nowMs
    if (Number.isFinite(ms)) countdown = `${next.prefix} ${formatCountdown(ms)}`
  }
  return { label: LABEL[round.state], tone: TONE[round.state], countdown }
}
