import { describe, expect, it } from 'vitest'
import type { CurrentRound, LedgerEntry } from './api.types'
import {
  countdownOf,
  hbar,
  loadLanding,
  roundIdsByRecency,
  statsOf,
  utcClock,
  type LandingSource,
} from './landing'
import { mockCurrentRound, mockGhostStats, mockHealth, mockLedger, mockRound } from './mock'

const failing = async (): Promise<never> => {
  throw new Error('down')
}

const mockSource: LandingSource = {
  currentRound: async () => mockCurrentRound('entry'),
  ghost: async () => mockGhostStats(),
  health: async () => mockHealth(),
  ledger: async () => mockLedger(),
  round: async (id) => {
    const round = mockRound(id)
    if (!round) throw new Error(`no ${id}`)
    return round
  },
}

const deadSource: LandingSource = {
  currentRound: failing,
  ghost: failing,
  health: failing,
  ledger: failing,
  round: failing,
}

function entry(ref: string, consensusTimestamp: string, extra: Partial<LedgerEntry> = {}): LedgerEntry {
  return {
    sequence: 1,
    consensusTimestamp,
    kind: 'revenue',
    source: 'entry',
    amountTinybar: '50000000',
    unit: 'tinybar',
    counterparty: '0.0.1',
    tx: 'tx',
    ref,
    isTeam: false,
    url: 'https://example.test',
    ...extra,
  }
}

describe('hbar', () => {
  it('formats tinybar as HBAR without float rounding', () => {
    expect(hbar('50000000')).toBe('0.5')
    expect(hbar('100000000')).toBe('1')
    expect(hbar('1234500000')).toBe('12.345')
    expect(hbar(0n)).toBe('0')
    expect(hbar('-150000000')).toBe('-1.5')
  })
})

describe('roundIdsByRecency', () => {
  it('lists each round once, newest first, and skips fortune ids', () => {
    const ids = roundIdsByRecency([
      entry('r-old', '100.000000001'),
      entry('f-1a2b3c4d', '500.000000000'),
      entry('r-new', '300.000000000'),
      entry('r-old', '200.000000000'),
    ])
    expect(ids).toEqual(['r-new', 'r-old'])
  })
})

describe('statsOf', () => {
  it('leaves team entries out and sums only HBAR refunds', () => {
    const stats = statsOf({
      entries: [
        entry('r-1', '1.0'),
        entry('r-2', '2.0', { isTeam: true }),
        entry('r-1', '3.0', { source: 'refund', kind: 'cost', amountTinybar: '50000000' }),
        entry('r-1', '4.0', { source: 'refund', kind: 'cost', amountTinybar: '25000000', unit: 'wei' }),
        entry('r-3', '5.0', { source: 'hcs', kind: 'cost', amountTinybar: '1200000' }),
      ],
      totals: { revenueTinybar: '0', costTinybar: '0', netTinybar: '0', gasCostWei: '0', distinctOutsidePayers: 0 },
      teamAccounts: [],
    })
    expect(stats).toEqual({ sealed: 1, paidEntries: 1, refunds: 1, refundedTinybar: 50000000n })
  })
})

describe('countdownOf', () => {
  const base: CurrentRound = {
    id: 'r-1',
    state: 'entry',
    opensAt: '2026-12-05T10:05:00Z',
    entryClosesAt: '2026-12-05T10:06:00Z',
    closesAt: '2026-12-05T10:10:00Z',
    entryFeeTinybar: '50000000',
    commit: null,
    openQuote: null,
    serverTime: '2026-12-05T10:05:30Z',
  }
  const at = (iso: string) => Date.parse(iso)

  it('counts down to entry close during the entry window', () => {
    expect(countdownOf(base, at('2026-12-05T10:05:30Z'))).toEqual({ label: 'Entry closes in', clock: '00:30' })
  })

  it('shows zero, not a negative time, once the target has passed', () => {
    expect(countdownOf(base, at('2026-12-05T10:07:00Z')).clock).toBe('00:00')
  })

  it('shows no clock for states without a target', () => {
    expect(countdownOf({ ...base, state: 'revealed' }, 0)).toEqual({ label: 'Settled', clock: null })
  })
})

describe('utcClock', () => {
  it('prints the UTC time of day', () => {
    expect(utcClock(Date.parse('2026-12-05T09:07:03Z'))).toBe('09:07:03')
  })
})

describe('loadLanding', () => {
  it('composes the live view from the mock fixtures', async () => {
    const data = await loadLanding(mockSource, () => 1000)
    expect(data.api).toBe('operational')
    expect(data.round?.state).toBe('entry')
    expect(data.ghost?.record.n).toBe(5)
    expect(data.proof.length).toBeGreaterThan(0)
    expect(data.proof.every((row) => row.round !== null)).toBe(true)
    expect(data.stats?.paidEntries).toBeGreaterThan(0)
  })

  it('degrades to empty sections when every call fails', async () => {
    const data = await loadLanding(deadSource)
    expect(data).toMatchObject({ api: 'unreachable', round: null, ghost: null, ledger: null, proof: [], stats: null })
    expect(data.serverOffsetMs).toBeNull()
  })

  it('reports a degraded API when health answers ok false', async () => {
    const data = await loadLanding({ ...mockSource, health: async () => ({ ...mockHealth(), ok: false }) })
    expect(data.api).toBe('degraded')
  })

  it('keeps a proof row with no round when one round fetch fails', async () => {
    const data = await loadLanding({ ...mockSource, round: failing })
    expect(data.proof.length).toBeGreaterThan(0)
    expect(data.proof.every((row) => row.round === null)).toBe(true)
  })
})
