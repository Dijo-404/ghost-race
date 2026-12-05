import type { LandingData } from '../../lib/landing'
import { ChartWindow } from '../ui/ChartWindow'
import { Card } from '../ui/Card'
import { Stat } from '../ui/Stat'
import { Split } from './Split'

const UNAVAILABLE = 'Live data unavailable'

function calibrationSummary(bins: { bin: string; upRate: number | null; n: number }[]): string {
  return bins
    .map((b) => (b.upRate === null ? `${b.bin}: no data yet, n = ${b.n}` : `${b.bin}: ${Math.round(b.upRate * 100)}% UP, n = ${b.n}`))
    .join('; ')
}

export function GhostRecord({ data }: { data: LandingData | null }) {
  const ghost = data?.ghost ?? null
  const loading = data === null
  const record = ghost?.record
  return (
    <Split
      id="ghost"
      eyebrow="The ghost"
      title={
        <>
          Its record against the market. <span className="text-paper">Not against players.</span>
        </>
      }
      description="Wins count UP or DOWN calls that matched the move. Flat counts calls inside the 3 bps band. Brier is the average squared error of the ghost's probability, where lower is better."
    >
      <div className="space-y-6">
        <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
          <Card>
            <Stat label="Wins" value={record?.w ?? null} sampleSize={record?.n} />
          </Card>
          <Card>
            <Stat label="Losses" value={record?.l ?? null} sampleSize={record?.n} />
          </Card>
          <Card>
            <Stat label="Flat" value={record?.t ?? null} sampleSize={record?.n} />
          </Card>
          <Card>
            <Stat
              label="Brier score"
              value={record ? (record.brier === null ? null : record.brier.toFixed(3)) : null}
              sampleSize={record?.n}
            />
          </Card>
        </div>
        {loading || !ghost ? <p className="text-sm text-muted">{loading ? 'Loading' : UNAVAILABLE}</p> : null}
        {ghost ? (
          <p className="font-mono text-[13px] text-muted">
            n = {ghost.record.n} scored rounds, {`Ghost's Fortune`} {ghost.fortune.hit} of {ghost.fortune.n} (n ={' '}
            {ghost.fortune.n}). A sample this small can swing with a few rounds.
          </p>
        ) : null}
        {ghost ? (
          <ChartWindow
            title="calibration.bins"
            tags={[{ label: 'UP rate', color: 'ghost' }]}
            summary={calibrationSummary(ghost.calibration)}
          >
            <ul className="space-y-4">
              {ghost.calibration.map((bin) => (
                <li key={bin.bin} className="grid grid-cols-[6.5rem_1fr] items-center gap-3 md:grid-cols-[8rem_1fr_9rem] md:gap-4">
                  <span className="font-mono text-[13px] text-soft">{bin.bin}</span>
                  <span aria-hidden="true" className="block h-2 min-w-0 overflow-hidden rounded-full bg-surface-3 md:col-start-2">
                    {bin.upRate === null ? null : (
                      <span className="block h-full rounded-full bg-ghost" style={{ width: `${bin.upRate * 100}%` }} />
                    )}
                  </span>
                  <span className="col-span-2 text-[13px] text-muted md:col-span-1 md:col-start-3">
                    {bin.upRate === null ? `No data yet, n = ${bin.n}` : `${Math.round(bin.upRate * 100)}% UP, n = ${bin.n}`}
                  </span>
                </li>
              ))}
            </ul>
          </ChartWindow>
        ) : null}
      </div>
    </Split>
  )
}
