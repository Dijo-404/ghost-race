import type { LandingData } from '../../lib/landing'
import { hbar, utcClock } from '../../lib/landing'
import { Button } from '../ui/Button'
import { Split } from './Split'

const UNAVAILABLE = 'Live data unavailable'

export function LedgerSummary({ data }: { data: LandingData | null }) {
  const ledger = data?.ledger ?? null
  const loading = data === null
  const revenueEntries = ledger?.entries.filter((e) => e.kind === 'revenue' && !e.isTeam).length ?? null
  const rows = ledger
    ? [
        { label: 'Revenue', value: `${hbar(ledger.totals.revenueTinybar)} HBAR`, n: revenueEntries },
        { label: 'Cost', value: `${hbar(ledger.totals.costTinybar)} HBAR`, n: null },
        { label: 'Net', value: `${hbar(ledger.totals.netTinybar)} HBAR`, n: null },
        { label: 'Gas, in wei (not added to HBAR)', value: ledger.totals.gasCostWei, n: null },
        {
          label: 'Distinct outside payers',
          value: String(ledger.totals.distinctOutsidePayers),
          n: ledger.totals.distinctOutsidePayers,
        },
      ]
    : [{ label: 'Totals', value: loading ? 'Loading' : UNAVAILABLE, n: null }]
  return (
    <Split
      id="ledger"
      eyebrow="Ledger"
      title={
        <>
          Revenue and cost. <span className="text-paper">In tinybar, shown in HBAR.</span>
        </>
      }
      description={
        <>
          <p>Team accounts are left out. Revenue counts only payments the Mirror Node confirms as settled.</p>
          <div className="mt-6">
            <Button href="/ledger" variant="secondary">
              Open the full ledger
            </Button>
          </div>
        </>
      }
    >
      <div className="overflow-hidden rounded-xl border border-edge bg-surface-1">
        <dl className="divide-y divide-line">
          {rows.map((row) => (
            <div key={row.label} className="grid grid-cols-[1fr_auto] items-baseline gap-4 px-5 py-4 md:px-6">
              <dt className="text-[15px] text-muted">{row.label}</dt>
              <dd className="break-all text-right font-mono text-[15px] text-paper">
                {row.value}
                {row.n !== null ? <span className="ml-3 text-xs text-muted">n = {row.n}</span> : null}
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <p className="mt-4 text-[13px] text-muted">
        Data as of {data && data.loadedAt > 0 ? `${utcClock(data.loadedAt)} UTC` : 'not yet loaded'}. Method line:
        totals come from the API ledger feed, team accounts excluded.
      </p>
    </Split>
  )
}
