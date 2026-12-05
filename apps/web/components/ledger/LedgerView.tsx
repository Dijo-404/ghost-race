import type { ReactNode } from 'react'
import type { Ledger } from '../../lib/api.types'
import { formatHbar, formatWei, ledgerProblem, listedRevenue } from './format'
import { LedgerTable } from './LedgerTable'

export type LedgerError = { message: string; hint: string }

type Props = { ledger: Ledger | null; error: LedgerError | null; readAt?: string }

const METHOD =
  'Revenue and cost are summed from the entries listed below. Team accounts are excluded from revenue. Testnet gas on Sepolia is shown apart and is not in costs or net.'

function Total({ label, value, note }: { label: string; value: ReactNode; note: string }) {
  return (
    <div className="flex flex-col gap-2 rounded-xl border border-line bg-panel p-5">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className="font-mono text-2xl text-paper lg:text-3xl">{value}</dd>
      <p className="text-xs text-muted">{note}</p>
    </div>
  )
}

export function LedgerView({ ledger, error, readAt }: Props) {
  const problem = ledger && ledgerProblem(ledger)
  if (!ledger || problem) {
    const shown = problem ? { message: 'The ledger has a value this page cannot show.', hint: problem } : error
    return (
      <section className="space-y-6">
        <h1 className="text-2xl font-semibold tracking-tight">Ledger</h1>
        {shown && (
          <div role="alert" className="space-y-1">
            <p className="text-sm">{shown.message}</p>
            <p className="text-sm text-muted">{shown.hint}</p>
          </div>
        )}
      </section>
    )
  }

  const { totals, entries, teamAccounts } = ledger
  const costText = totals.costTinybar === '0' ? '0' : `-${formatHbar(totals.costTinybar)}`
  const net = formatHbar(totals.netTinybar)
  const netText = net.startsWith('-') || net === '0' ? net : `+${net}`
  const mismatch = listedRevenue(entries) !== BigInt(totals.revenueTinybar)

  return (
    <section className="space-y-8 lg:space-y-10">
      <header className="space-y-3 border-b border-line pb-8">
        <h1 className="text-2xl font-semibold tracking-tight lg:text-4xl">Ledger</h1>
        <p className="max-w-2xl text-sm text-muted">
          Every revenue and cost entry the ghost wrote to the public ledger. Each row links to HashScan.
        </p>
      </header>

      <dl aria-label="Totals" className="grid gap-4 sm:grid-cols-2 xl:grid-cols-5">
        <Total
          label="Revenue"
          value={`${formatHbar(totals.revenueTinybar)} HBAR`}
          note={`${totals.revenueTinybar} tinybar`}
        />
        <Total label="Costs" value={`${costText} HBAR`} note={`${totals.costTinybar} tinybar`} />
        <Total label="Net" value={`${netText} HBAR`} note={`${totals.netTinybar} tinybar`} />
        <Total label="Testnet gas (Sepolia)" value={formatWei(totals.gasCostWei)} note="Not in costs or net." />
        <Total
          label="Distinct outside payers"
          value={String(totals.distinctOutsidePayers)}
          note="Team wallets excluded"
        />
      </dl>

      {mismatch && <p role="alert" className="text-sm">Rows do not add up to totals</p>}

      {teamAccounts.length > 0 && (
        <ul aria-label="Team accounts" className="flex flex-wrap gap-2 text-xs">
          {teamAccounts.map((account) => (
            <li key={account} className="rounded border border-line px-2 py-1 font-mono">
              {account} <span className="text-muted">Team, excluded from revenue</span>
            </li>
          ))}
        </ul>
      )}

      <LedgerTable entries={entries} />

      <footer className="space-y-2 border-t border-line pt-4 text-xs text-muted">
        <p>{METHOD}</p>
        {readAt && <p className="font-mono">{`Data as of ${readAt} UTC, read when this page loaded.`}</p>}
      </footer>
    </section>
  )
}
