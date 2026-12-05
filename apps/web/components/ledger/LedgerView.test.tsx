import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Ledger, LedgerEntry } from '../../lib/api.types'
import { mockLedger } from '../../lib/mock'
import { LedgerView } from './LedgerView'
import { filterEntries } from './LedgerTable'

function copy(): Ledger {
  return JSON.parse(JSON.stringify(mockLedger())) as Ledger
}

function firstEntry(ledger: Ledger): LedgerEntry {
  const entry = ledger.entries[0]
  if (!entry) throw new Error('mock ledger has no entries')
  return entry
}

function render(ledger: Ledger) {
  return renderToString(<LedgerView ledger={ledger} error={null} />)
}

// The row's <tr> is the chunk that holds its HashScan link.
function rowOf(html: string, url: string): string {
  const row = html.split('<tr ').find((chunk) => chunk.includes(`href="${url}"`))
  if (!row) throw new Error(`no row links ${url}`)
  return row
}

describe('LedgerView', () => {
  it('shows the empty-state text when there are no entries', () => {
    const ledger = copy()
    ledger.entries = []
    const html = render(ledger)

    expect(html).toContain('No ledger entries yet. Entries appear after the first settled payment or refund.')
  })

  it('labels a team row "Team, excluded" and dims it', () => {
    const ledger = copy()
    ledger.teamAccounts = []
    ledger.entries.forEach((entry, i) => (entry.isTeam = i === 0))
    const entry = firstEntry(ledger)
    const row = rowOf(render(ledger), entry.url)

    expect(row).toContain('>Team, excluded<')
    expect(row).toContain('opacity-50')
  })

  it('shows no row label or dimming when no entry is a team row', () => {
    const ledger = copy()
    ledger.teamAccounts = []
    ledger.entries.forEach((entry) => (entry.isTeam = false))
    const html = render(ledger)

    expect(html).not.toContain('Team, excluded')
    expect(html).not.toContain('opacity-50')
  })

  it('links each row to HashScan with the entry url exactly', () => {
    const ledger = copy()
    const html = render(ledger)

    expect(ledger.entries.length).toBeGreaterThan(0)
    for (const entry of ledger.entries) {
      expect(html).toContain(`href="${entry.url}"`)
    }
  })

  it('opens only external HashScan links in a new tab and keeps round links in the app', () => {
    const ledger = copy()
    const entry = firstEntry(ledger)
    entry.ref = 'r-2026-12-05T10:05Z'
    const html = render(ledger)

    expect(html).toContain('href="/reveal/r-2026-12-05T10:05Z"')
    expect(html).not.toMatch(/href="\/[^"]*"[^>]*target=/)
    expect(html).toContain(`href="${entry.url}" target="_blank" rel="noopener noreferrer"`)
    expect(html).toContain('<span class="sr-only"> (opens in a new tab)</span>')
  })

  it('renders one stacked card per entry for phones, next to the table from xl up', () => {
    const ledger = copy()
    const html = render(ledger)
    const cards = html.split('<li class="rounded-xl').slice(1)

    expect(html).toContain('aria-label="Ledger entries" class="flex flex-col gap-3 xl:hidden"')
    expect(html).toContain('class="hidden xl:block"')
    expect(cards).toHaveLength(ledger.entries.length)
    for (const entry of ledger.entries) {
      expect(cards.some((card) => card.includes(`href="${entry.url}"`) && card.includes(entry.counterparty))).toBe(true)
    }
  })

  it('does not link a HashScan url that is not https', () => {
    const ledger = copy()
    firstEntry(ledger).url = 'javascript:alert(1)'
    const html = render(ledger)

    expect(html).not.toContain('javascript:')
  })

  it('keeps wei gas out of revenue, costs and net', () => {
    const withGas = copy()
    withGas.entries = [
      ...withGas.entries,
      {
        sequence: 999,
        consensusTimestamp: '1764929110.000000000',
        kind: 'cost',
        source: 'gas',
        amountTinybar: '5000000000000000',
        unit: 'wei',
        payee: null,
        counterparty: '0x9999999999999999999999999999999999999999',
        tx: '0xcd34',
        ref: 'r-2026-12-05T10:40Z',
        isTeam: false,
        url: 'https://sepolia.etherscan.io/tx/0xcd34',
      },
    ]
    withGas.totals.gasCostWei = (BigInt(withGas.totals.gasCostWei) + 5000000000000000n).toString()

    const money = (html: string) => [...html.matchAll(/<dd class="[^"]*">(.*?)<\/dd>/g)].slice(0, 3).map((m) => m[1])
    const base = money(render(copy()))
    const gas = render(withGas)

    expect(base).toHaveLength(3)
    expect(money(gas)).toEqual(base)
    expect(gas).toContain('5000000000000000 wei')
    expect(gas).not.toContain('Rows do not add up to totals')
  })

  it('shows the warning when listed revenue does not match the total', () => {
    const ledger = copy()
    ledger.totals.revenueTinybar = (BigInt(ledger.totals.revenueTinybar) + 1n).toString()
    const html = render(ledger)

    expect(html).toContain('Rows do not add up to totals')
  })

  it('shows no warning when the listed rows match the total', () => {
    expect(render(copy())).not.toContain('Rows do not add up to totals')
  })

  it.each([
    ['a bad consensus timestamp', (entry: LedgerEntry) => (entry.consensusTimestamp = '1764929110.000000000Z')],
    ['a decimal tinybar amount', (entry: LedgerEntry) => (entry.amountTinybar = '50000000.0')],
    ['an out-of-range timestamp', (entry: LedgerEntry) => (entry.consensusTimestamp = '99999999999999')],
  ])('shows the message and hint instead of throwing on %s', (_, corrupt) => {
    const ledger = copy()
    const entry = firstEntry(ledger)
    corrupt(entry)
    const html = render(ledger)

    expect(html).toContain('The ledger has a value this page cannot show.')
    expect(html).toContain(`entry ${entry.sequence}:`)
    expect(html).not.toContain('<tr ')
  })

  it('shows the message and hint instead of throwing on a bad total', () => {
    const ledger = copy()
    ledger.totals.netTinybar = '1.5'
    const html = render(ledger)

    expect(html).toContain('The ledger has a value this page cannot show.')
    expect(html).toContain('totals: Not a tinybar amount: 1.5')
    expect(html).not.toContain('<tr ')
  })

  it('shows the error message and hint when the ledger failed to load', () => {
    const html = renderToString(
      <LedgerView ledger={null} error={{ message: 'The API is unreachable.', hint: 'Try again in a few seconds.' }} />,
    )

    expect(html).toContain('The API is unreachable.')
    expect(html).toContain('Try again in a few seconds.')
  })
})

describe('filterEntries', () => {
  const entries = (): LedgerEntry[] => copy().entries.map((e, i) => ({ ...e, isTeam: i === 0 }))

  it('keeps only the chosen kind', () => {
    const shown = filterEntries(entries(), 'cost', 'all')

    expect(shown.length).toBeGreaterThan(0)
    expect(shown.every((e) => e.kind === 'cost')).toBe(true)
  })

  it('keeps team rows only for the team filter and outside rows only for the outside filter', () => {
    const all = entries()
    const team = filterEntries(all, 'all', 'team')
    const outside = filterEntries(all, 'all', 'outside')

    expect(team.every((e) => e.isTeam)).toBe(true)
    expect(outside.some((e) => e.isTeam)).toBe(false)
    expect(team.length + outside.length).toBe(all.length)
  })

  it('returns nothing when no entry matches, and never the whole list', () => {
    const all = entries().map((e) => ({ ...e, kind: 'revenue' as const, isTeam: false }))

    expect(filterEntries(all, 'cost', 'all')).toEqual([])
    expect(filterEntries(all, 'all', 'team')).toEqual([])
  })
})
