import type { ReactNode } from 'react'
import { countdownOf, utcClock, type ApiStatus, type LandingData } from '../../lib/landing'
import { MONO, MUTED, PANEL } from './style'

const API_TEXT: Record<ApiStatus, string> = {
  operational: 'Operational',
  degraded: 'Degraded',
  unreachable: 'Unreachable',
}

const UNAVAILABLE = 'Live data unavailable'

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid grid-cols-[7.5rem_1fr] gap-3 border-t border-[#23252a] py-3 first:border-t-0 md:grid-cols-[9rem_1fr]">
      <dt className={`text-sm ${MUTED}`}>{label}</dt>
      <dd className={`min-w-0 break-words text-sm text-[#f7f8f8] ${MONO}`}>{children}</dd>
    </div>
  )
}

export function Instrument({ data, nowMs }: { data: LandingData | null; nowMs: number | null }) {
  const round = data?.round ?? null
  const ghost = data?.ghost ?? null
  const live = (value: ReactNode | null) => (data === null ? 'Loading' : value ?? UNAVAILABLE)
  const countdown = round && nowMs !== null ? countdownOf(round, nowMs) : null

  return (
    <aside aria-label="Live system status" className={`relative p-5 md:p-6 ${PANEL}`}>
      {(['top-0 left-0 border-t border-l', 'top-0 right-0 border-t border-r', 'bottom-0 left-0 border-b border-l', 'bottom-0 right-0 border-b border-r'] as const).map((pos) => (
        <span key={pos} aria-hidden="true" className={`absolute size-2.5 border-white/30 ${pos}`} />
      ))}
      <div className={`flex items-center justify-between text-[12px] uppercase tracking-[0.4px] ${MUTED}`}>
        <span>Live system</span>
        <span className={MONO}>
          {nowMs === null ? '--:--:-- UTC' : `${utcClock(nowMs)} UTC`}
        </span>
      </div>
      <dl className="mt-4">
        <Row label="Round">{live(round?.id)}</Row>
        <Row label={countdown?.label ?? 'Round state'}>
          {live(round ? (countdown?.clock ? `${round.state} · ${countdown.clock}` : round.state) : null)}
        </Row>
        <Row label="Ghost">{live(round ? (round.commit ? 'Sealed on Hedera' : 'Seal pending') : null)}</Row>
        <Row label="Newest commit">
          {live(round ? (round.commit ? `${round.commit.topicId} #${round.commit.sequence}` : 'No commit yet') : null)}
        </Row>
        <Row label="Record">
          {live(ghost ? `W ${ghost.record.w} · L ${ghost.record.l} · T ${ghost.record.t} · n ${ghost.record.n}` : null)}
        </Row>
        <Row label="Brier score">
          {live(ghost ? (ghost.record.brier === null ? 'No data yet' : ghost.record.brier.toFixed(3)) : null)}
        </Row>
      </dl>
      <div className="mt-4 flex items-center justify-between border-t border-[#23252a] pt-4 text-sm">
        <span className={MUTED}>API status</span>
        <span className="inline-flex min-h-7 items-center gap-2 rounded-full border border-white/12 px-3 text-[13px] text-[#f7f8f8]">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-[#d0d6e0]" />
          {data === null ? 'Checking' : API_TEXT[data.api]}
        </span>
      </div>
    </aside>
  )
}
