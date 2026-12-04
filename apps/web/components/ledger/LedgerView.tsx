import type { Ledger, LedgerEntry } from '../../lib/api.types'
import { consensusToDate, formatHbar, formatWei, ledgerProblem, listedRevenue } from './format'
import { refHref } from './links-stub'

export type LedgerError = { message: string; hint: string }

type Props = { ledger: Ledger | null; error: LedgerError | null }

const EMPTY = 'No ledger entries yet. Entries appear after the first settled payment or refund.'

function hashscanHref(url: string): string | null {
  return /^https:\/\//.test(url) ? url : null
}

function amountText(entry: LedgerEntry): string {
  if (entry.unit === 'wei') return formatWei(entry.amountTinybar)
  const sign = entry.kind === 'cost' && entry.amountTinybar !== '0' ? '-' : ''
  return `${sign}${formatHbar(entry.amountTinybar)} HBAR`
}

function Row({ entry }: { entry: LedgerEntry }) {
  const when = consensusToDate(entry.consensusTimestamp)
  const ref = refHref(entry.ref)
  const hashscan = hashscanHref(entry.url)
  return (
    <li className={`space-y-2 rounded-md border border-line bg-panel p-4 text-sm ${entry.isTeam ? 'opacity-50' : ''}`}>
      <div className="flex items-baseline justify-between gap-4">
        <time dateTime={when.toISOString()} className="text-xs text-muted">
          {when.toISOString().slice(0, 16).replace('T', ' ')} UTC
        </time>
        <span className="font-mono">{amountText(entry)}</span>
      </div>
      <p className="text-muted">
        {entry.kind} · {entry.source}
        {entry.isTeam && <span className="ml-2 rounded border border-line px-1.5 text-xs">Team, excluded</span>}
      </p>
      <p className="font-mono text-xs">{entry.counterparty}</p>
      {entry.kind === 'cost' && entry.payee && <p className="font-mono text-xs text-muted">Paid to {entry.payee}</p>}
      <div className="flex justify-between gap-4 text-xs">
        {ref ? (
          <a className="font-mono underline" href={ref}>
            {entry.ref}
          </a>
        ) : (
          <span className="font-mono text-muted">{entry.ref}</span>
        )}
        {hashscan && (
          <a className="underline" href={hashscan}>
            HashScan
          </a>
        )}
      </div>
    </li>
  )
}

export function LedgerView({ ledger, error }: Props) {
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
    <section className="space-y-6">
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">Ledger</h1>
        <p className="text-sm text-muted">Every revenue and cost entry the ghost wrote to the public ledger. Each row links to HashScan.</p>
      </header>

      <dl aria-label="Totals" className="space-y-1 rounded-md border border-line bg-panel p-4">
        <div className="flex items-baseline justify-between gap-4 py-1">
          <dt className="text-sm text-muted">Revenue</dt>
          <dd className="font-mono">
            {formatHbar(totals.revenueTinybar)} HBAR
            <span className="ml-2 text-xs text-muted">{totals.revenueTinybar} tinybar</span>
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 py-1">
          <dt className="text-sm text-muted">Costs</dt>
          <dd className="font-mono">
            {costText} HBAR
            <span className="ml-2 text-xs text-muted">{totals.costTinybar} tinybar</span>
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 py-1">
          <dt className="text-sm text-muted">Net</dt>
          <dd className="font-mono">
            {netText} HBAR
            <span className="ml-2 text-xs text-muted">{totals.netTinybar} tinybar</span>
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 py-1">
          <dt className="text-sm text-muted">Testnet gas (Sepolia)</dt>
          <dd className="font-mono">
            {formatWei(totals.gasCostWei)}
            <span className="ml-2 text-xs text-muted">Not in costs or net.</span>
          </dd>
        </div>
        <div className="flex items-baseline justify-between gap-4 py-1">
          <dt className="text-sm text-muted">Distinct outside payers</dt>
          <dd className="font-mono">
            {totals.distinctOutsidePayers}
            <span className="ml-2 text-xs text-muted">Team wallets excluded</span>
          </dd>
        </div>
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

      {entries.length === 0 ? (
        <p className="text-sm text-muted">{EMPTY}</p>
      ) : (
        <ul className="space-y-3">
          {entries.map((entry) => (
            <Row key={`${entry.sequence}-${entry.tx}`} entry={entry} />
          ))}
        </ul>
      )}
    </section>
  )
}
