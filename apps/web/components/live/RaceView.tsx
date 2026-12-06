import { PriceChart } from '../chart/PriceChart'
import { ChartWindow } from '@/components/ui/ChartWindow'
import { Card } from '@/components/ui/Card'
import { KeyValuePanel } from '@/components/ui/KeyValuePanel'
import { PageHeader } from '@/components/ui/PageHeader'
import { Stat } from '@/components/ui/Stat'
import { StatusPill, type Tone } from '@/components/ui/Badge'
import { moveText, playerLine, timeLeft } from './math'
import type { LiveView } from './race'
import type { RoundState } from '../../lib/api.types'

type Props = {
  view: LiveView | null
  nowMs: number | null
  error: { message: string; hint: string } | null
}

const STATE_TONE: Record<RoundState, Tone> = {
  sealed: 'neutral',
  entry: 'accent',
  racing: 'accent',
  closed: 'warn',
  revealed: 'success',
  void: 'danger',
}

function clock(ms: number): string {
  const s = Math.ceil(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export function RaceView({ view, nowMs, error }: Props) {
  return (
    <section className="space-y-8">
      <PageHeader
        eyebrow="Live"
        title="Live race"
        description={view ? `Round ${view.round.id}` : undefined}
        actions={view ? <StatusPill tone={STATE_TONE[view.round.state]} pulse={view.round.state === 'racing'}>{view.round.state}</StatusPill> : null}
      />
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
  const counting = round.state === 'entry' || round.state === 'racing'
  const chart = choice ? (
    <PriceChart unit="bps" price={view.move} player={playerLine(view.move, choice)} ghost="hidden" ariaLabel="Your line against the hidden ghost line" height={360} />
  ) : (
    <PriceChart price={view.price} ghost="hidden" ariaLabel="Price line with the ghost hidden" height={360} />
  )

  return (
    <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
      <div className="lg:col-span-8">
        <ChartWindow
          title={choice ? 'move.bps' : 'price.window'}
          tags={choice ? [{ label: 'Race', color: 'player' }] : []}
          summary={`Ghost line hidden until the reveal. ${round.state === 'closed' ? 'Waiting for the reveal.' : 'The race is live.'}`}
        >
          {chart}
        </ChartWindow>
      </div>

      <aside className="flex flex-col gap-6 lg:col-span-4">
        <div className="grid grid-cols-2 gap-6">
          <Stat label="Time left" value={counting ? (nowMs === null ? '--:--' : clock(timeLeft(Date.parse(round.closesAt), nowMs))) : '—'} />
          <Stat label="Current move" value={last ? moveText(last.v) : '—'} sampleSize={view.move.length} />
        </div>

        <KeyValuePanel
          title="Round"
          rows={[
            { label: 'Round', value: round.id },
            { label: 'Opens', value: round.opensAt },
            { label: 'Closes', value: round.closesAt },
          ]}
        />

        <Card variant="panel" className="space-y-2">
          <p className="eyebrow">Pick</p>
          <p className="text-sm text-soft">{choice ? `Your pick: ${choice}` : 'No pick on this account for this round.'}</p>
        </Card>

        <Card variant="panel" className="space-y-2">
          <p className="eyebrow">Result</p>
          {round.state === 'closed' && <p className="text-sm text-soft">Waiting for the reveal</p>}
          {round.state === 'entry' && <p className="text-sm text-soft">Entry is open.</p>}
          {round.state === 'sealed' && <p className="text-sm text-soft">The race has not started.</p>}
          {round.state === 'racing' && <p className="text-sm text-soft">The race is live. The ghost line stays hidden until the reveal.</p>}
        </Card>
      </aside>
    </div>
  )
}
