import { describe, expect, it } from 'vitest'
import type { Ledger, LedgerEntry } from '../../lib/api.types'
import { consensusToDate, formatHbar, formatWei, ledgerProblem, listedRevenue } from './format'

function entry(over: Partial<LedgerEntry>): LedgerEntry {
  return {
    sequence: 1,
    consensusTimestamp: '0.0',
    kind: 'revenue',
    source: 'entry',
    amountTinybar: '0',
    unit: 'tinybar',
    counterparty: '0.0.1',
    tx: '0.0.1@0.0',
    ref: 'r-2026-12-05T10:40Z',
    isTeam: false,
    url: 'https://hashscan.io/testnet/transaction/0.0.1-0-0',
    ...over,
  }
}

describe('formatHbar', () => {
  it('converts tinybar to HBAR and trims trailing zeros', () => {
    expect(formatHbar('50000000')).toBe('0.5')
    expect(formatHbar('0')).toBe('0')
    expect(formatHbar('-125000000')).toBe('-1.25')
    expect(formatHbar('100000000')).toBe('1')
    expect(formatHbar('1')).toBe('0.00000001')
    expect(formatHbar('-0')).toBe('0')
  })

  it('rejects anything that is not an integer string', () => {
    expect(() => formatHbar('0.5')).toThrow(RangeError)
    expect(() => formatHbar('')).toThrow(RangeError)
    expect(() => formatHbar('1e8')).toThrow(RangeError)
  })
})

describe('formatWei', () => {
  it('shows the integer digits with the wei unit and no conversion', () => {
    expect(formatWei('1000000000000000')).toBe('1000000000000000 wei')
    expect(formatWei('0')).toBe('0 wei')
  })

  it('rejects signed or decimal values', () => {
    expect(() => formatWei('-1')).toThrow(RangeError)
    expect(() => formatWei('1.5')).toThrow(RangeError)
  })
})

describe('consensusToDate', () => {
  it('reads seconds.nanos as a UTC instant', () => {
    expect(consensusToDate('0.5').toISOString()).toBe('1970-01-01T00:00:00.500Z')
    expect(consensusToDate('1764929110.000000000').toISOString()).toBe('2025-12-05T10:05:10.000Z')
    expect(consensusToDate('0.123456789').getTime()).toBe(123)
  })

  it('rejects malformed timestamps', () => {
    expect(() => consensusToDate('2026-12-05T10:00:00Z')).toThrow(RangeError)
    expect(() => consensusToDate('1.1234567890')).toThrow(RangeError)
  })

  it('rejects timestamps outside the Date range', () => {
    expect(() => consensusToDate('99999999999999')).toThrow(RangeError)
  })
})

describe('ledgerProblem', () => {
  const ledger = (): Ledger => ({
    totals: {
      revenueTinybar: '50000000',
      costTinybar: '0',
      netTinybar: '50000000',
      gasCostWei: '0',
      distinctOutsidePayers: 1,
    },
    entries: [entry({ sequence: 7, amountTinybar: '50000000' })],
    teamAccounts: [],
  })

  it('is null for a well-formed ledger', () => {
    expect(ledgerProblem(ledger())).toBeNull()
  })

  it('names the entry with a bad timestamp or amount', () => {
    const badTime = ledger()
    badTime.entries[0] = entry({ sequence: 7, consensusTimestamp: '1764929110.000000000Z' })
    expect(ledgerProblem(badTime)).toBe('entry 7: Not a consensus timestamp: 1764929110.000000000Z')

    const badAmount = ledger()
    badAmount.entries[0] = entry({ sequence: 7, amountTinybar: '50000000.0' })
    expect(ledgerProblem(badAmount)).toBe('entry 7: Not a tinybar amount: 50000000.0')
  })

  it('names the total that is malformed', () => {
    const bad = ledger()
    bad.totals.gasCostWei = '1.5'
    expect(ledgerProblem(bad)).toBe('totals: Not a wei amount: 1.5')
  })
})

describe('listedRevenue', () => {
  it('sums only settled non-team tinybar revenue rows', () => {
    const rows = [
      entry({ amountTinybar: '50000000' }),
      entry({ amountTinybar: '50000000', isTeam: true }),
      entry({ amountTinybar: '7', kind: 'cost' }),
      entry({ amountTinybar: '9', unit: 'wei' }),
    ]
    expect(listedRevenue(rows)).toBe(50000000n)
  })
})
