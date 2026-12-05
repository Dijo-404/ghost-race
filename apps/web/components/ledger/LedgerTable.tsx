'use client'

import { useState } from 'react'
import type { LedgerEntry } from '../../lib/api.types'
import { Badge } from '../ui/Badge'
import { Table } from '../ui/Table'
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
          className={`min-h-11 rounded-md border px-3 text-sm md:min-h-9 ${
            value === o.value ? 'border-edge-strong bg-surface-3 text-paper' : 'border-edge text-muted hover:text-soft'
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

const LINK = 'inline-flex min-h-11 items-center text-primary-hover underline underline-offset-4 transition-colors hover:text-paper md:min-h-0'

function RefLink({ target }: { target: string }) {
  const href = refHref(target)
  if (!href) return <span className="text-muted">{target}</span>
  return <a className={LINK} href={href}>{target}</a>
}

function HashscanLink({ url }: { url: string }) {
  const href = hashscanHref(url)
  if (!href) return null
  return (
    <a className={LINK} href={href} target="_blank" rel="noopener noreferrer">
      HashScan
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  )
}

function EntryCard({ entry }: { entry: LedgerEntry }) {
  const when = consensusToDate(entry.consensusTimestamp)
  return (
    <li className={`rounded-xl border border-edge bg-surface-1 p-4 ${entry.isTeam ? 'opacity-50' : ''}`}>
      <div className="flex items-start justify-between gap-3">
        <p className="text-sm text-paper">
          {entry.kind} · {entry.source}
          {entry.isTeam && <Badge className="ml-2">Team, excluded</Badge>}
        </p>
        <p className="whitespace-nowrap text-right font-mono text-sm text-paper">{amountText(entry)}</p>
      </div>
      <time dateTime={when.toISOString()} className="mt-1 block font-mono text-xs text-muted">
        {when.toISOString().slice(0, 16).replace('T', ' ')}
      </time>
      <p className="mt-3 break-all font-mono text-xs text-soft">
        {entry.counterparty}
        {entry.kind === 'cost' && entry.payee && <span className="block text-muted">Paid to {entry.payee}</span>}
      </p>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-x-4 font-mono text-xs">
        <RefLink target={entry.ref} />
        <HashscanLink url={entry.url} />
      </div>
    </li>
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
        <>
          <ul aria-label="Ledger entries" className="flex flex-col gap-3 xl:hidden">
            {shown.map((entry) => (
              <EntryCard key={`${entry.sequence}-${entry.tx}`} entry={entry} />
            ))}
          </ul>
          <div className="hidden xl:block">
            <Table caption="Ledger entries, each with its HashScan link where one is valid">
              <thead>
                <tr>
                  <th scope="col">When (UTC)</th>
                  <th scope="col">Kind and source</th>
                  <th scope="col">Counterparty</th>
                  <th scope="col" className="text-right">Amount</th>
                  <th scope="col">Round or fortune</th>
                  <th scope="col" className="text-right">Chain</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((entry) => {
                  const when = consensusToDate(entry.consensusTimestamp)
                  return (
                    <tr key={`${entry.sequence}-${entry.tx}`} className={entry.isTeam ? 'opacity-50' : undefined}>
                      <td>
                        <time dateTime={when.toISOString()} className="whitespace-nowrap font-mono text-xs text-muted">
                          {when.toISOString().slice(0, 16).replace('T', ' ')}
                        </time>
                      </td>
                      <td>
                        {entry.kind} · {entry.source}
                        {entry.isTeam && <Badge className="ml-2">Team, excluded</Badge>}
                      </td>
                      <td className="font-mono text-xs">
                        <div className="max-w-56 break-all">
                          {entry.counterparty}
                          {entry.kind === 'cost' && entry.payee && (
                            <span className="block text-muted">Paid to {entry.payee}</span>
                          )}
                        </div>
                      </td>
                      <td className="text-right font-mono whitespace-nowrap">{amountText(entry)}</td>
                      <td className="font-mono text-xs">
                        <RefLink target={entry.ref} />
                      </td>
                      <td className="text-right text-xs">
                        <HashscanLink url={entry.url} />
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </Table>
          </div>
        </>
      )}
    </div>
  )
}
