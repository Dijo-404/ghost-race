import type { GhostStats, HcsRef, Ledger } from '@/lib/api.types'
import type { ApiStatus, Peer } from '@/lib/dashboard'
import { sealedAgo } from '@/components/race/format'
import { Button } from '@/components/ui/Button'
import { StatusPill, type Tone } from '@/components/ui/Badge'
import { KeyValuePanel } from '@/components/ui/KeyValuePanel'
import { Stat } from '@/components/ui/Stat'

const PANEL = 'space-y-5 rounded-xl border border-edge bg-surface-1 p-6'

export function GhostSummary({ stats }: { stats: GhostStats | null }) {
  const n = stats?.record.n
  return (
    <section aria-labelledby="ghost-heading" className={PANEL}>
      <h2 id="ghost-heading" className="text-headline text-paper">
        Ghost
      </h2>
      <div className="grid grid-cols-2 gap-5">
        <Stat label="Record" value={stats ? `${stats.record.w}-${stats.record.l}-${stats.record.t}` : null} sampleSize={n} />
        <Stat label="Brier" value={stats?.record.brier != null ? stats.record.brier.toFixed(2) : null} sampleSize={n} />
      </div>
      <Button href="/ghost" variant="secondary" size="md">
        Ghost profile
      </Button>
    </section>
  )
}

// The player's picks endpoint is not wired yet, so this only links to /picks.
export function PicksPrompt({ account }: { account: string | null }) {
  return (
    <section aria-labelledby="picks-heading" className={PANEL}>
      <h2 id="picks-heading" className="text-headline text-paper">
        My picks
      </h2>
      {account ? (
        <>
          <p className="text-sm text-muted">
            Account <span className="font-mono text-soft">{account}</span>. Your picks, outcomes and refunds are on the picks page.
          </p>
          <Button href="/picks" variant="secondary" size="md">
            Open my picks
          </Button>
        </>
      ) : (
        <>
          <p className="text-sm text-muted">Connect a wallet to see your picks.</p>
          <Button href="/connect" variant="secondary" size="md">
            Sign in
          </Button>
        </>
      )}
    </section>
  )
}

export function LedgerSummary({ ledger }: { ledger: Ledger | null }) {
  const row = (tinybar: string | undefined) => (tinybar === undefined ? 'No data yet' : <span className="tnum">{`${tinybar} tinybar`}</span>)
  const entries = ledger?.entries.filter((e) => !e.isTeam).length
  return (
    <section aria-label="Ledger summary" className="space-y-3">
      <KeyValuePanel
        title="Ledger"
        rows={[
          { label: 'Revenue', value: row(ledger?.totals.revenueTinybar) },
          { label: 'Cost', value: row(ledger?.totals.costTinybar) },
          { label: 'Net', value: row(ledger?.totals.netTinybar) },
        ]}
      />
      {entries !== undefined ? <p className="font-mono text-xs text-faint">{`n = ${entries}`}</p> : null}
      <Button href="/ledger" variant="secondary" size="md">
        Open the ledger
      </Button>
    </section>
  )
}

const API_TONE: Record<ApiStatus, Tone> = { operational: 'success', degraded: 'warn', unreachable: 'danger' }
const API_LABEL: Record<ApiStatus, string> = { operational: 'OPERATIONAL', degraded: 'DEGRADED', unreachable: 'UNREACHABLE' }

function peerText(value: Peer): string {
  if (value === null) return 'No data yet'
  return value ? 'up' : 'down'
}

type SystemProps = { api: ApiStatus | null; ghost: Peer; settlement: Peer; commit: HcsRef | null; nowMs: number | null }

export function SystemStatus({ api, ghost, settlement, commit, nowMs }: SystemProps) {
  const age = commit && nowMs !== null ? `${sealedAgo(commit.consensusTimestamp, nowMs)} ago` : commit ? '--:--' : 'No data yet'
  return (
    <section aria-label="System status">
      <KeyValuePanel
        title="System"
        rows={[
          { label: 'API', value: api ? API_LABEL[api] : 'No data yet' },
          { label: 'Ghost', value: peerText(ghost) },
          { label: 'Settlement', value: peerText(settlement) },
          { label: 'Last commit', value: age },
        ]}
        status={
          api ? <StatusPill tone={API_TONE[api]}>{API_LABEL[api]}</StatusPill> : <StatusPill tone="neutral">No data yet</StatusPill>
        }
      />
    </section>
  )
}
