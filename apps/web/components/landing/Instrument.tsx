import type { ReactNode } from 'react'
import { countdownOf, type ApiStatus, type LandingData } from '../../lib/landing'
import { KeyValuePanel, type KeyValueRow } from '../ui/KeyValuePanel'
import { StatusPill, type Tone } from '../ui/Badge'
import { UtcClock } from '../ui/UtcClock'

const API_TEXT: Record<ApiStatus, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  unreachable: 'Unreachable',
}

const API_TONE: Record<ApiStatus, Tone> = {
  operational: 'success',
  degraded: 'warn',
  unreachable: 'danger',
}

const UNAVAILABLE = 'Live data unavailable'

export function Instrument({ data, nowMs }: { data: LandingData | null; nowMs: number | null }) {
  const round = data?.round ?? null
  const ghost = data?.ghost ?? null
  const live = (value: ReactNode | null) => (
    <span className="[word-break:normal] [overflow-wrap:anywhere]">{data === null ? 'Loading' : value ?? UNAVAILABLE}</span>
  )
  const countdown = round && nowMs !== null ? countdownOf(round, nowMs) : null
  const rows: KeyValueRow[] = [
    { label: 'Round', value: live(round?.id) },
    {
      label: countdown?.label ?? 'Round state',
      value: live(round ? (countdown?.clock ? `${round.state} · ${countdown.clock}` : round.state) : null),
    },
    { label: 'Ghost', value: live(round ? (round.commit ? 'Sealed on Hedera' : 'Seal pending') : null) },
    {
      label: 'Newest commit',
      value: live(round ? (round.commit ? `${round.commit.topicId} #${round.commit.sequence}` : 'No commit yet') : null),
    },
    {
      label: 'Record',
      value: live(ghost ? `W ${ghost.record.w} · L ${ghost.record.l} · T ${ghost.record.t} · n\u00a0${ghost.record.n}` : null),
    },
    {
      label: 'Brier score',
      value: live(ghost ? (ghost.record.brier === null ? 'No data yet' : ghost.record.brier.toFixed(3)) : null),
    },
    { label: 'UTC', value: <UtcClock className="text-soft" /> },
  ]
  const api = data?.api ?? null
  return (
    <KeyValuePanel
      title="Live system"
      rows={rows}
      status={
        <>
          <span className="text-sm text-muted">API status</span>
          <StatusPill tone={api ? API_TONE[api] : 'neutral'} pulse={api === 'operational'}>
            {api ? API_TEXT[api] : 'Checking'}
          </StatusPill>
        </>
      }
    />
  )
}
