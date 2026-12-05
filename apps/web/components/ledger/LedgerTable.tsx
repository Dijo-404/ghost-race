'use client'

import { useState } from 'react'
import type { LedgerEntry } from '../../lib/api.types'
import { consensusToDate, formatHbar, formatWei } from './format'
import { refHref } from './links-stub'

type Kind = 'all' | LedgerEntry['kind']
type Account = 'all' | 'outside' | 'team'

const KINDS: { value: Kind; label: string }[] = [
  { value: 'all', label: 'All kinds' },
  { value: 'revenue', label: 'Revenue' },
  { value: 'cost', label: 'Cost' },
  { value: 'veto', label: 'Veto' },
]

const ACCOUNTS: { value: Account; label: string }[] = [
  { value: 'all', label: 'All accounts' },
  { value: 'outside', label: 'Outside only' },
  { value: 'team', label: 'Team only' },
]

const EMPTY = 'No ledger entries yet. Entries appear after the first settled payment or refund.'

function hashscanHref(url: string): string | null {
  return /^https:\/\//.test(url) ? url : null
}

function amountText(entry: LedgerEntry): string {
  if (entry.unit === 'wei') return formatWei(entry.amountTinybar)
  const sign = entry.kind === 'cost' && entry.amountTinybar !== '0' ? '-' : ''
  return `${sign}${formatHbar(entry.amountTinybar)} HBAR`
}

function FilterGroup<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: T; label: string }[]
  value: T
  onChange: (v: T) => void
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`min-h-11 rounded-md border px-3 text-sm ${
            value === o.value ? 'border-paper text-paper' : 'border-line text-muted'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  )
}

export function filterEntries(entries: LedgerEntry[], kind: Kind, account: Account): LedgerEntry[] {
  return entries.filter(
    (e) => (kind === 'all' || e.kind === kind) && (account === 'all' || (account === 'team') === e.isTeam),
  )
}

export function LedgerTable({ entries }: { entries: LedgerEntry[] }) {
  const [kind, setKind] = useState<Kind>('all')
  const [account, setAccount] = useState<Account>('all')
  const shown = filterEntries(entries, kind, account)

  if (entries.length === 0) return <p className="text-sm text-muted">{EMPTY}</p>

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        <FilterGroup label="Filter by kind" options={KINDS} value={kind} onChange={setKind} />
        <FilterGroup label="Filter by account" options={ACCOUNTS} value={account} onChange={setAccount} />
      </div>
      {shown.length === 0 ? (
        <p className="text-sm text-muted">No entries match these filters.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-line bg-panel">
          <table className="w-full min-w-[44rem] text-left text-sm">
            <caption className="sr-only">Ledger entries, each with its HashScan link where one is valid</caption>
            <thead>
              <tr className="border-b border-line text-xs text-muted">
                <th scope="col" className="px-4 py-3 font-medium">When (UTC)</th>
                <th scope="col" className="px-4 py-3 font-medium">Kind and source</th>
                <th scope="col" className="px-4 py-3 font-medium">Counterparty</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                <th scope="col" className="px-4 py-3 font-medium">Round or fortune</th>
                <th scope="col" className="px-4 py-3 text-right font-medium">Chain</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => {
                const when = consensusToDate(entry.consensusTimestamp)
                const ref = refHref(entry.ref)
                const hashscan = hashscanHref(entry.url)
                return (
                  <tr
                    key={`${entry.sequence}-${entry.tx}`}
                    className={`border-b border-line align-top ${entry.isTeam ? 'opacity-50' : ''}`}
                  >
                    <td className="px-4 py-3">
                      <time dateTime={when.toISOString()} className="whitespace-nowrap font-mono text-xs text-muted">
                        {when.toISOString().slice(0, 16).replace('T', ' ')}
                      </time>
                    </td>
                    <td className="px-4 py-3">
                      {entry.kind} · {entry.source}
                      {entry.isTeam && (
                        <span className="ml-2 rounded border border-line px-1.5 text-xs">Team, excluded</span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs break-all">
                      {entry.counterparty}
                      {entry.kind === 'cost' && entry.payee && (
                        <span className="block text-muted">Paid to {entry.payee}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right font-mono whitespace-nowrap">{amountText(entry)}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {ref ? (
                        <a className="underline" href={ref}>{entry.ref}</a>
                      ) : (
                        <span className="text-muted">{entry.ref}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-right text-xs">
                      {hashscan && (
                        <a className="underline" href={hashscan}>HashScan</a>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
