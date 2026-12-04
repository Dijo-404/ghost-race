import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Ledger, LedgerEntry } from '../../lib/api.types'
import { mockLedger } from '../../lib/mock'
import { LedgerView } from './LedgerView'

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

describe('LedgerView', () => {
  it('shows the empty-state text when there are no entries', () => {
    const ledger = copy()
    ledger.entries = []
    const html = render(ledger)

    expect(html).toContain('No ledger entries yet. Entries appear after the first settled payment or refund.')
  })

  it('labels a team row "Team, excluded" and dims it', () => {
    const ledger = copy()
    firstEntry(ledger).isTeam = true
    const html = render(ledger)

    expect(html).toContain('Team, excluded')
    expect(html).toContain('opacity-50')
  })

  it('links each row to HashScan with the entry url exactly', () => {
    const ledger = copy()
    const html = render(ledger)

    expect(ledger.entries.length).toBeGreaterThan(0)
    for (const entry of ledger.entries) {
      expect(html).toContain(`href="${entry.url}"`)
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

    const money = (html: string) => [...html.matchAll(/<dd class="font-mono">(.*?)<\/dd>/g)].slice(0, 3).map((m) => m[1])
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

  it('shows the error message and hint when the ledger failed to load', () => {
    const html = renderToString(
      <LedgerView ledger={null} error={{ message: 'The API is unreachable.', hint: 'Try again in a few seconds.' }} />,
    )

    expect(html).toContain('The API is unreachable.')
    expect(html).toContain('Try again in a few seconds.')
  })
})
