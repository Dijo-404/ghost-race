import { describe, expect, it, vi } from 'vitest'
import type { PicksRow, RoundsRow } from '@ghost/store'
import type { GhostClient } from '../ghostclient.js'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import { createFakeHcs } from '../hcs.js'
import { createLogger } from '../log.js'
import { runScheduler, type Lease } from '../rounds.js'
import { createPicks, type Claim, type Hcs, type PickDeps, type PickStore, type VerifyResult } from './picks.js'

const OPEN = new Date('2026-12-05T10:05:00Z')
const config = { GHOST_ACCOUNT_ID: '0.0.9', ENTRY_FEE_TINYBAR: '50000000', ENTRY_WINDOW_SECONDS: 60 }
const WINDOW_END = new Date(OPEN.getTime() + 60_000)
const DEADLINE = new Date(WINDOW_END.getTime() + REVEAL_GRACE_SECONDS * 1000)

// Fails the first kv write that matches, then lets later writes through.
const once = (match: (key: string, value: unknown) => boolean) => {
  let spent = false
  return (key: string, value: unknown) => {
    if (spent || !match(key, value)) return false
    spent = true
    return true
  }
}

function row(over: Partial<PicksRow> = {}): PicksRow {
  return {
    id: 'p1',
    round_id: 'r-2026-12-05T10:05Z',
    player_account: '0.0.123',
    choice: 'UP',
    payment_tx: 'free-abc',
    paid_at: null,
    hcs_ts: null,
    created_at: new Date(OPEN.getTime() + 5_000),
    hcs_seq: null,
    outcome: null,
    refund_tx: null,
    ledger_seq: null,
    ...over,
  }
}

function harness(opts: {
  rows?: PicksRow[]
  verify?: () => Promise<VerifyResult>
  revenue?: () => Promise<{ sequence: number; consensusTimestamp: string }>
  failKv?: (key: string, value: unknown) => boolean
  findSent?: PickDeps['findSent']
} = {}) {
  let now = new Date(OPEN.getTime() + 10_000)
  const rows = new Map<string, PicksRow>((opts.rows ?? []).map((r) => [r.id, r]))
  const kv = new Map<string, unknown>()
  const hcs = createFakeHcs({ clock: () => now.getTime() })
  const setHcsCalls: Array<[string, Hcs & { ledgerSeq: string | null }]> = []
  const verify = vi.fn(opts.verify ?? (async (): Promise<VerifyResult> => ({ ok: true, inWindow: true })))
  const recordRevenue = vi.fn(opts.revenue ?? (async () => ({ sequence: 7, consensusTimestamp: '1764929120.000000000' })))
  const refund = vi.fn<GhostClient['refund']>(async () => ({ tx: 'refund-tx' }))

  const store: PickStore = {
    pending: async () => [...rows.values()].filter((r) => r.hcs_seq === null),
    awaitingLedger: async () =>
      [...rows.values()].filter((r) => r.hcs_seq !== null && r.ledger_seq === null && r.outcome === null && !r.payment_tx.startsWith('free-')),
    round: async () => ({ id: 'r', opens_at: OPEN, closes_at: WINDOW_END } as RoundsRow),
    setHcs: async (id, value) => {
      setHcsCalls.push([id, value])
      const r = rows.get(id)!
      rows.set(id, {
        ...r,
        hcs_seq: value.hcsSeq,
        hcs_ts: value.hcsTs ?? r.hcs_ts,
        ledger_seq: value.ledgerSeq ?? r.ledger_seq,
      })
    },
    setOutcome: async (id, outcome, refundTx) => {
      rows.set(id, { ...rows.get(id)!, outcome, refund_tx: refundTx })
    },
    getKv: async <T>(key: string) => (kv.has(key) ? (kv.get(key) as T) : null),
    setKv: async (key, value) => {
      if (opts.failKv?.(key, value)) throw new Error('db down')
      kv.set(key, value)
    },
    claim: async (key, value) => {
      if (kv.has(key)) return { inserted: false, value: kv.get(key) as Claim }
      kv.set(key, value)
      return { inserted: true, value }
    },
  }

  const deps: PickDeps = {
    store,
    hcs,
    ghost: { refund } as unknown as Pick<GhostClient, 'refund'>,
    verify,
    recordRevenue,
    findSent: opts.findSent ?? (async () => null),
    config,
    clock: () => now,
    log: createLogger(() => {}),
  }
  const engine = createPicks(deps)
  return {
    engine,
    hcs,
    rows,
    kv,
    setHcsCalls,
    verify,
    recordRevenue,
    refund,
    setNow: (t: Date) => (now = t),
    sent: () => hcs.messages('rounds').filter((m) => m.type === 'pick'),
  }
}

describe('picks job', () => {
  it('publishes a free pick once, without verifying payment or writing the ledger', async () => {
    const h = harness({ rows: [row()] })
    await h.engine.tick()
    await h.engine.tick()

    expect(h.sent()).toHaveLength(1)
    expect(h.sent()[0]).toEqual({
      v: 1,
      type: 'pick',
      id: 'r-2026-12-05T10:05Z',
      player: '0.0.123',
      choice: 'UP',
      paymentTx: 'free-abc',
    })
    expect(h.setHcsCalls).toEqual([['p1', { hcsSeq: '1', hcsTs: expect.stringMatching(/^\d+\.\d{9}$/), ledgerSeq: null }]])
    expect(h.verify).not.toHaveBeenCalled()
    expect(h.recordRevenue).not.toHaveBeenCalled()
  })

  it('publishes a settled paid pick inside the window and stores hcs and ledger sequences', async () => {
    const h = harness({ rows: [row({ id: 'p2', payment_tx: '0.0.123@1764929110.000000000' })] })
    await h.engine.tick()

    expect(h.sent()).toHaveLength(1)
    expect(h.verify).toHaveBeenCalledWith('0.0.123@1764929110.000000000', {
      payee: '0.0.9',
      amountTinybar: '50000000',
      windowStart: OPEN,
      windowEnd: WINDOW_END,
    })
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
    const stored = h.rows.get('p2')!
    expect(stored.hcs_seq).toBe('1')
    expect(stored.hcs_ts).toMatch(/^\d+\.\d{9}$/)
    expect(stored.ledger_seq).toBe('7')
    expect(h.kv.get('pick-ledger:p2')).toEqual({ status: 'done', ledgerSeq: '7' })
  })

  it('retries only the ledger step when recordEntryRevenue throws once', async () => {
    const revenue = vi
      .fn<() => Promise<{ sequence: number; consensusTimestamp: string }>>()
      .mockRejectedValueOnce(new Error('mirror down'))
      .mockResolvedValue({ sequence: 9, consensusTimestamp: '1764929130.000000000' })
    const h = harness({ rows: [row({ id: 'p3', payment_tx: '0.0.1@1' })], revenue })

    await h.engine.tick()
    expect(h.kv.get('pick-ledger:p3')).toEqual({ status: 'pending' })
    expect(h.rows.get('p3')!.ledger_seq).toBeNull()

    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    expect(revenue).toHaveBeenCalledTimes(2)
    expect(h.kv.get('pick-ledger:p3')).toEqual({ status: 'done', ledgerSeq: '9' })
    expect(h.rows.get('p3')!.ledger_seq).toBe('9')
  })

  it('after a crash between publish and setPickHcsSeq, publishes nothing and restores hcs_seq from kv', async () => {
    const h = harness({ rows: [row({ id: 'p4' })] })
    h.kv.set('pick-sent:p4', { hcsSeq: '42', hcsTs: '1764929100.000000000' })
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.rows.get('p4')!.hcs_seq).toBe('42')
    expect(h.rows.get('p4')!.hcs_ts).toBe('1764929100.000000000')
  })

  it('requests one late_entry refund and sets outcome late for a pick settled outside the window', async () => {
    const h = harness({
      rows: [row({ id: 'p5', payment_tx: '0.0.1@2' })],
      verify: async () => ({ ok: true, inWindow: false }),
    })
    await h.engine.tick()
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.refund).toHaveBeenCalledWith({
      roundId: 'r-2026-12-05T10:05Z',
      account: '0.0.123',
      amountTinybar: '50000000',
      reason: 'late_entry',
    })
    expect(h.rows.get('p5')!.outcome).toBe('late')
    expect(h.rows.get('p5')!.refund_tx).toBe('refund-tx')
    expect(h.kv.has('pick-rejected:p5')).toBe(false)
  })

  it('keeps a paid pick pending and unpublished while verification throws', async () => {
    const h = harness({
      rows: [row({ id: 'p9', payment_tx: '0.0.1@4' })],
      verify: async () => {
        throw new Error('mirror 503')
      },
    })
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.kv.has('pick-rejected:p9')).toBe(false)
    expect(h.rows.get('p9')!.outcome).toBeNull()
  })

  it('never publishes a paid pick that fails verification, and rejects it only after entry close plus 60 s', async () => {
    const h = harness({
      rows: [row({ id: 'p6', payment_tx: '0.0.1@3' })],
      verify: async () => ({ ok: false, reason: 'wrong_amount' }),
    })
    await h.engine.tick()
    h.setNow(new Date(WINDOW_END.getTime() + 59_000))
    await h.engine.tick()
    expect(h.kv.has('pick-rejected:p6')).toBe(false)

    h.setNow(new Date(WINDOW_END.getTime() + 61_000))
    await h.engine.tick()
    expect(h.sent()).toHaveLength(0)
    expect(h.kv.get('pick-rejected:p6')).toEqual({ reason: 'wrong_amount' })
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('does not publish a free pick created outside the entry window', async () => {
    const h = harness({ rows: [row({ id: 'p7', created_at: new Date(WINDOW_END.getTime() + 1) })] })
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.rows.get('p7')!.outcome).toBe('late')
  })

  it('stops calling verify after the publish deadline and rejects a paid pick it cannot verify', async () => {
    const verify = vi.fn(async (): Promise<VerifyResult> => {
      throw new Error('mirror 503')
    })
    const h = harness({ rows: [row({ id: 'p10', payment_tx: '0.0.1@5' })], verify })
    await h.engine.tick()
    expect(h.kv.has('pick-rejected:p10')).toBe(false)

    h.setNow(DEADLINE)
    await h.engine.tick()
    expect(h.kv.get('pick-rejected:p10')).toEqual({ reason: 'verify_error' })
    const calls = verify.mock.calls.length
    await h.engine.tick()
    expect(verify.mock.calls.length).toBe(calls)
    expect(h.sent()).toHaveLength(0)
    expect(h.refund).not.toHaveBeenCalled()
  })

  it('refunds and marks late a paid pick verified in window only after the publish deadline', async () => {
    const h = harness({
      rows: [row({ id: 'p14', payment_tx: '0.0.1@7' })],
      verify: async () => ({ ok: true, inWindow: true }),
    })
    h.setNow(DEADLINE)
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.rows.get('p14')!.outcome).toBe('late')
    expect(h.kv.has('pick-rejected:p14')).toBe(false)
  })

  it('marks a free pick late and does not publish it after the publish deadline', async () => {
    const h = harness({ rows: [row({ id: 'p11', created_at: new Date(OPEN.getTime() + 5_000) })] })
    h.setNow(DEADLINE)
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.rows.get('p11')!.outcome).toBe('late')
  })

  it('publishes once when the pick-sent write fails once', async () => {
    const h = harness({
      rows: [row({ id: 'p12' })],
      failKv: once((key) => key === 'pick-sent:p12'),
    })
    await h.engine.tick()
    await h.engine.tick()

    expect(h.sent()).toHaveLength(1)
    expect(h.kv.get('pick-sent:p12')).toEqual({ hcsSeq: '1', hcsTs: expect.stringMatching(/^\d+\.\d{9}$/) })
    expect(h.rows.get('p12')!.hcs_seq).toBe('1')
  })

  it('records revenue once when the pick-ledger done write fails once', async () => {
    const h = harness({
      rows: [row({ id: 'p13', payment_tx: '0.0.1@6' })],
      failKv: once((key, value) => key === 'pick-ledger:p13' && (value as { status: string }).status === 'done'),
    })
    await h.engine.tick()
    await h.engine.tick()

    expect(h.sent()).toHaveLength(1)
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
    expect(h.kv.get('pick-ledger:p13')).toEqual({ status: 'done', ledgerSeq: '7' })
    expect(h.rows.get('p13')!.ledger_seq).toBe('7')
  })

  it('publishes a new pick within 2 s on a 1 s poll, exactly once', async () => {
    vi.useFakeTimers()
    try {
      const h = harness()
      const lease = { on: () => undefined, release: () => undefined } as unknown as Lease
      const stop = runScheduler({ log: createLogger(() => {}), lock: async () => lease, tick: () => h.engine.tick() })

      h.rows.set('p8', row({ id: 'p8' }))
      await vi.advanceTimersByTimeAsync(2000)
      expect(h.sent()).toHaveLength(1)

      await vi.advanceTimersByTimeAsync(3000)
      expect(h.sent()).toHaveLength(1)
      await stop()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('publish claim across crashes', () => {
  it('a crash between publish and the pick-sent write publishes once and restores the sequence from the Mirror', async () => {
    let failing = true
    const h: ReturnType<typeof harness> = harness({
      rows: [row({ id: 'p20', payment_tx: 'free-p20' })],
      failKv: (key) => failing && key === 'pick-sent:p20',
      findSent: async (_round, paymentTx) =>
        h.sent().some((m) => m.paymentTx === paymentTx) ? { hcsSeq: '1', hcsTs: null } : null,
    })
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    expect(h.kv.has('pick-sent:p20')).toBe(false)

    failing = false
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    expect(h.kv.get('pick-sent:p20')).toEqual({ hcsSeq: '1', hcsTs: null })
    expect(h.rows.get('p20')!.hcs_seq).toBe('1')
  })

  it('a publish claim left by a crash before the send publishes the pick once', async () => {
    const h = harness({ rows: [row({ id: 'p21' })] })
    h.kv.set('pick-claim:p21', 'publish')
    await h.engine.tick()
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    expect(h.rows.get('p21')!.hcs_seq).toBe('1')
  })

  it('a late claim from results.ts refunds a verified paid pick and never publishes it', async () => {
    const h = harness({ rows: [row({ id: 'p22', payment_tx: '0.0.1@7' })] })
    h.kv.set('pick-claim:p22', 'late')
    await h.engine.tick()
    expect(h.sent()).toHaveLength(0)
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.rows.get('p22')!.outcome).toBe('late')
  })

  it('a late claim on a free pick publishes nothing and sets outcome late without a refund', async () => {
    const h = harness({ rows: [row({ id: 'p23' })] })
    h.kv.set('pick-claim:p23', 'late')
    await h.engine.tick()
    expect(h.sent()).toHaveLength(0)
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.rows.get('p23')!.outcome).toBe('late')
  })
})
