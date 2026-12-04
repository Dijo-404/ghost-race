import { describe, expect, it } from 'vitest'
import type { LedgerEntry } from '../../lib/api.types'
import { consensusToDate, formatHbar, formatWei, listedRevenue } from './format'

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
