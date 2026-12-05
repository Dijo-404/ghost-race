import Link from 'next/link'
import { hbar, utcClock, type LandingData } from '../../lib/landing'
import { EYEBROW, H2, LINK, MONO, MUTED, PANEL, SECTION } from './style'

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
        { label: 'Distinct outside payers', value: String(ledger.totals.distinctOutsidePayers), n: ledger.totals.distinctOutsidePayers },
      ]
    : null
  return (
    <section id="ledger" aria-labelledby="ledger-title" className={SECTION}>
      <div className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <p className={EYEBROW}>Ledger</p>
          <h2 id="ledger-title" className={`mt-4 ${H2}`}>
            Revenue and cost. <span className="text-[#f7f8f8]">In tinybar, shown in HBAR.</span>
          </h2>
          <p className={`mt-6 text-[15px] leading-6 ${MUTED}`}>
            Team accounts are left out. Revenue counts only payments the Mirror Node confirms as settled.
          </p>
          <Link href="/ledger" className={`mt-6 inline-flex min-h-11 items-center text-[15px] ${LINK}`}>
            Open the full ledger
          </Link>
        </div>
        <div className="lg:col-span-8">
          <dl className={`divide-y divide-[#23252a] overflow-hidden rounded-xl ${PANEL}`}>
            {(rows ?? [{ label: 'Totals', value: loading ? 'Loading' : UNAVAILABLE, n: null }]).map((row) => (
              <div key={row.label} className="grid grid-cols-[1fr_auto] items-baseline gap-4 px-5 py-4 md:px-6">
                <dt className={`text-[15px] ${MUTED}`}>{row.label}</dt>
                <dd className={`break-all text-right text-[15px] text-[#f7f8f8] ${MONO}`}>
                  {row.value}
                  {row.n !== null ? <span className={`ml-3 text-[12px] ${MUTED}`}>n = {row.n}</span> : null}
                </dd>
              </div>
            ))}
          </dl>
          <p className={`mt-4 text-[13px] ${MUTED}`}>
            Data as of {data && data.loadedAt > 0 ? `${utcClock(data.loadedAt)} UTC` : 'not yet loaded'}. Method line:
            totals come from the API ledger feed, team accounts excluded.
          </p>
        </div>
      </div>
    </section>
  )
}
