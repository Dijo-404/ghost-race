import Link from 'next/link'
import { CalibrationChart } from '../chart/CalibrationChart'
import type { GhostStats } from '../../lib/api.types'
import { ensApp, hashscanTopic } from '../../lib/links'
import { fortuneParts, validRecord, type GhostIdentity, type GhostRecord } from '../../lib/ens'
import { smallSampleNote } from './format'
import { MetricRow } from './MetricRow'

type Props = { name: string; identity: GhostIdentity; stats: GhostStats | null }

function sameRecord(a: GhostRecord, b: GhostStats['record']): boolean {
  return (
    a.w === b.w && a.l === b.l && a.t === b.t && a.n === b.n && a.brier === b.brier && a.fortuneHit === b.fortuneHit
  )
}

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
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Ghost profile</h1>
        {shownName && (
          <p>
            <a className="font-mono text-ghost underline" href={ensApp(shownName)}>{shownName}</a>
          </p>
        )}
        {account && (
          <p className="text-sm text-muted">
            Ghost account{' '}
            <a className="font-mono underline" href={`https://hashscan.io/testnet/account/${account}`}>
              {account}
            </a>
          </p>
        )}
        {topics && (
          <ul className="flex flex-wrap gap-4 text-sm text-muted">
            <li><a className="underline" href={hashscanTopic(topics.commits)}>Commits {topics.commits}</a></li>
            <li><a className="underline" href={hashscanTopic(topics.rounds)}>Rounds {topics.rounds}</a></li>
            <li><a className="underline" href={hashscanTopic(topics.ledger)}>Ledger {topics.ledger}</a></li>
          </ul>
        )}
      </header>

      {!ensRecord && stats && (
        <p className="text-sm text-muted">Showing API stats; ENS record not available.</p>
      )}
      {identity.source === 'env' && identity.error && (
        <p className="text-sm text-muted">{identity.error}</p>
      )}
      {ensRecord && stats && !sameRecord(ensRecord, stats.record) && (
        <p className="text-sm text-muted">{`API differs; updated ${stats.record.updated}`}</p>
      )}

      {!record && !stats && <p>The API did not answer. Try again in a few seconds.</p>}
      {!record && stats && <p>The record is invalid; no record shown.</p>}

      {record && record.n === 0 && <p>No rounds yet.</p>}
      {record && record.n > 0 && (
        <section className="space-y-2">
          <dl>
            <MetricRow label="Record" value={`${record.w} W · ${record.l} L · ${record.t} T`} n={record.n} />
            <MetricRow label="Brier score" value={record.brier === null ? null : record.brier.toFixed(3)} n={record.n} />
            <MetricRow
              label="Fortune hit"
              value={fortune ? `${fortune.hit}/${fortune.n}` : null}
              n={fortune?.n ?? 0}
            />
          </dl>
          {note && <p className="text-sm text-muted">{note}</p>}
        </section>
      )}

      {stats && (
        <section className="space-y-4">
          <h2 className="text-lg font-semibold">Calibration</h2>
          <CalibrationChart bins={stats.calibration} />
          <dl>
            {stats.calibration.map((b) => (
              <MetricRow
                key={b.bin}
                label={b.bin}
                value={b.upRate === null ? null : `${Math.round(b.upRate * 100)}% UP`}
                n={b.n}
              />
            ))}
          </dl>
        </section>
      )}

      <p>
        <Link className="underline" href="/ledger">Open the ledger</Link>
      </p>
    </div>
  )
}
