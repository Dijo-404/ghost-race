import { CalibrationChart } from '../chart/CalibrationChart'
import type { GhostStats } from '../../lib/api.types'
import { ensApp, hashscanTopic } from '../../lib/links'
import { fortuneParts, validRecord, type GhostIdentity, type GhostRecord } from '../../lib/ens'
import { Button } from '../ui/Button'
import { Card } from '../ui/Card'
import { ChartWindow } from '../ui/ChartWindow'
import { PageHeader } from '../ui/PageHeader'
import { Stat } from '../ui/Stat'
import { CalibrationTable } from './CalibrationTable'
import { calibrationSummary, smallSampleNote } from './format'

type Props = { name: string; identity: GhostIdentity; stats: GhostStats | null }

function sameRecord(a: GhostRecord, b: GhostStats['record']): boolean {
  return (
    a.w === b.w && a.l === b.l && a.t === b.t && a.n === b.n && a.brier === b.brier && a.fortuneHit === b.fortuneHit
  )
}

const LINK = 'inline-flex min-h-11 items-center text-primary-hover underline underline-offset-4 transition-colors hover:text-paper md:min-h-0'
const NEW_TAB = <span className="sr-only"> (opens in a new tab)</span>

export function GhostProfile({ name, identity, stats }: Props) {
  const ensRecord = identity.source === 'ens' && identity.record && validRecord(identity.record) ? identity.record : null
  const apiRecord = stats && validRecord(stats.record) ? stats.record : null
  const record = ensRecord ?? apiRecord
  const shownName = name || stats?.name || ''
  const account = identity.accountId ?? stats?.ghostAccount ?? null
  const topics = identity.topics ?? stats?.topics ?? null
  const fortune = record ? fortuneParts(record.fortuneHit) : null
  const note = record ? smallSampleNote(record.n) : null

  return (
    <div className="space-y-12">
      <PageHeader
        eyebrow="Ghost"
        title="Ghost profile"
        description={
          <span className="flex flex-col gap-2">
            {shownName && (
              <a className="inline-flex min-h-11 items-center font-mono text-ghost underline underline-offset-4 transition-colors hover:text-paper md:min-h-0" href={ensApp(shownName)} target="_blank" rel="noopener noreferrer">
                {shownName}
                {NEW_TAB}
              </a>
            )}
            {account && (
              <span>
                Ghost account{' '}
                <a className="inline-flex min-h-11 items-center font-mono text-soft underline underline-offset-4 transition-colors hover:text-paper md:min-h-0" href={`https://hashscan.io/testnet/account/${account}`} target="_blank" rel="noopener noreferrer">
                  {account}
                  {NEW_TAB}
                </a>
              </span>
            )}
          </span>
        }
        actions={
          topics && (
            <ul className="flex flex-col gap-2 font-mono text-xs md:items-end">
              <li><a className={LINK} href={hashscanTopic(topics.commits)} target="_blank" rel="noopener noreferrer">Commits {topics.commits}{NEW_TAB}</a></li>
              <li><a className={LINK} href={hashscanTopic(topics.rounds)} target="_blank" rel="noopener noreferrer">Rounds {topics.rounds}{NEW_TAB}</a></li>
              <li><a className={LINK} href={hashscanTopic(topics.ledger)} target="_blank" rel="noopener noreferrer">Ledger {topics.ledger}{NEW_TAB}</a></li>
            </ul>
          )
        }
      />

      {!ensRecord && stats && <p className="text-sm text-muted">Showing API stats; ENS record not available.</p>}
      {identity.source === 'env' && identity.error && <p className="text-sm text-muted">{identity.error}</p>}
      {ensRecord && stats && !sameRecord(ensRecord, stats.record) && (
        <p className="text-sm text-muted">{`The ENS record differs from the API stats; API updated ${stats.record.updated}`}</p>
      )}

      {!record && !stats && <p className="text-soft">The API did not answer. Try again in a few seconds.</p>}
      {!record && stats && <p className="text-soft">The record is invalid; no record shown.</p>}

      {record && record.n === 0 && <p className="text-soft">No rounds yet.</p>}
      {record && record.n > 0 && (
        <section className="space-y-4" aria-label="Record">
          <div className="grid gap-4 md:grid-cols-3">
            <Card>
              <Stat label="Record" value={`${record.w} W · ${record.l} L · ${record.t} T`} note={`n = ${record.n} rounds`} />
            </Card>
            <Card>
              <Stat
                label="Brier score"
                value={record.brier === null ? null : record.brier.toFixed(3)}
                note={`n = ${record.n} rounds`}
              />
            </Card>
            <Card>
              <Stat
                label="Fortune hit"
                value={fortune && fortune.n > 0 ? `${fortune.hit}/${fortune.n}` : null}
                note={`n = ${fortune?.n ?? 0} rounds`}
              />
            </Card>
          </div>
          {note && <p className="text-sm text-muted">{note}</p>}
        </section>
      )}

      {stats && (
        <section className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,24rem)] lg:gap-12" aria-label="Calibration">
          <div className="min-w-0 space-y-4">
            <h2 className="text-headline text-paper">Calibration</h2>
            <ChartWindow
              title="calibration.bins"
              tags={[{ label: 'UP rate', color: 'ghost' }]}
              summary={calibrationSummary(stats.calibration)}
            >
              <CalibrationChart bins={stats.calibration} />
            </ChartWindow>
          </div>
          <div className="min-w-0 space-y-4">
            <h2 className="text-headline text-paper">By bin</h2>
            <CalibrationTable bins={stats.calibration} />
          </div>
        </section>
      )}

      <div>
        <Button href="/ledger" variant="secondary">Open the ledger</Button>
      </div>
    </div>
  )
}
