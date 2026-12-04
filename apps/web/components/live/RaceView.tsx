import { isFlat } from '@ghost/protocol/score'
import { PriceChart } from '../chart/PriceChart'
import { playerLine, timeLeft } from './math'
import type { LiveView } from './race'

type Props = {
  view: LiveView | null
  nowMs: number | null
  error: { message: string; hint: string } | null
}

function clock(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

function moveText(bps: number): string {
  return isFlat(bps) ? 'FLAT' : `${bps > 0 ? '+' : ''}${bps} bps`
}

export function RaceView({ view, nowMs, error }: Props) {
  return (
    <section className="space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Live race</h1>
      {error && (
        <p role="alert" className="text-sm text-muted">
          {error.message} {error.hint}
        </p>
      )}
      {!view && !error && <p className="text-sm text-muted">Loading the race.</p>}
      {view && <Body view={view} nowMs={nowMs} />}
    </section>
  )
}

function Body({ view, nowMs }: { view: LiveView; nowMs: number | null }) {
  const { round, choice } = view
  const last = view.move.at(-1)
  const chart = choice ? (
    <PriceChart unit="bps" price={view.move} player={playerLine(view.move, choice)} ghost="hidden" ariaLabel="Your line against the hidden ghost line" />
  ) : (
    <PriceChart price={view.price} ghost="hidden" ariaLabel="Price line with the ghost hidden" />
  )

  return (
    <>
      <dl className="grid grid-cols-2 gap-4 text-sm">
        <div>
          <dt className="text-muted">Time left</dt>
          <dd className="text-2xl tabular-nums">
            {round.state !== 'entry' && round.state !== 'racing'
              ? '—'
              : nowMs === null
                ? '--:--'
                : clock(timeLeft(Date.parse(round.closesAt), nowMs))}
          </dd>
        </div>
        <div>
          <dt className="text-muted">Current move</dt>
          <dd className="text-2xl tabular-nums">{last ? moveText(last.v) : '—'}</dd>
        </div>
      </dl>
      {chart}
      {round.state === 'closed' && <p className="text-sm">Waiting for the reveal</p>}
      {round.state === 'entry' && <p className="text-sm">Entry is open.</p>}
      {round.state === 'sealed' && <p className="text-sm">The race has not started.</p>}
      <p className="text-sm text-muted">{choice ? `Your pick: ${choice}` : 'No pick on this account for this round.'}</p>
    </>
  )
}
