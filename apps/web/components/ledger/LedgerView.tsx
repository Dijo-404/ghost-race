import type { Ledger } from '../../lib/api.types'
import { Badge } from '../ui/Badge'
import { Card } from '../ui/Card'
import { PageHeader } from '../ui/PageHeader'
import { Stat } from '../ui/Stat'
import { formatHbar, formatWei, ledgerProblem, listedRevenue } from './format'
import { LedgerTable } from './LedgerTable'

export type LedgerError = { message: string; hint: string }

type Props = { ledger: Ledger | null; error: LedgerError | null; readAt?: string }

const METHOD =
  'Revenue and cost are summed from the entries listed below. Team accounts are excluded from revenue. Testnet gas on Sepolia is shown apart and is not in costs or net.'

function Total({ label, value, note, wide }: { label: string; value: string; note: string; wide?: boolean }) {
  return (
    <Card className={wide ? 'xl:col-span-2' : undefined}>
      <Stat label={label} value={value} note={note} />
    </Card>
  )
}

export function LedgerView({ ledger, error, readAt }: Props) {
  const problem = ledger && ledgerProblem(ledger)
  if (!ledger || problem) {
    const shown = problem ? { message: 'The ledger has a value this page cannot show.', hint: problem } : error
    return (
      <section className="space-y-6">
        <PageHeader eyebrow="Ledger" title="Ledger" />
        {shown && (
          <div role="alert" className="space-y-1">
            <p className="text-sm text-paper">{shown.message}</p>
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
      <PageHeader
        eyebrow="Ledger"
        title="Ledger"
        description="Every revenue and cost entry the ghost wrote to the public ledger. Each row links to HashScan."
      />

      <div aria-label="Totals" className="grid break-words gap-4 sm:grid-cols-2 xl:grid-cols-6">
        <Total
          label="Revenue"
          value={`${formatHbar(totals.revenueTinybar)} HBAR`}
          note={`${totals.revenueTinybar} tinybar`}
        />
        <Total label="Costs" value={`${costText} HBAR`} note={`${totals.costTinybar} tinybar`} />
        <Total label="Net" value={`${netText} HBAR`} note={`${totals.netTinybar} tinybar`} />
        <Total label="Testnet gas (Sepolia)" value={formatWei(totals.gasCostWei)} note="Not in costs or net." wide />
        <Total
          label="Distinct outside payers"
          value={String(totals.distinctOutsidePayers)}
          note="Team wallets excluded"
        />
      </div>

      {mismatch && <p role="alert" className="text-sm text-paper">Rows do not add up to totals</p>}

      {teamAccounts.length > 0 && (
        <ul aria-label="Team accounts" className="flex flex-wrap gap-2 text-xs">
          {teamAccounts.map((account) => (
            <li key={account}>
              <Badge>
                {account} <span className="text-muted">Team, excluded from revenue</span>
              </Badge>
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
