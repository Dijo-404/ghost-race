import { describe, expect, it, vi } from 'vitest'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import { encodeMessage } from '@ghost/protocol/messages'
import type { Message } from '@ghost/protocol/types'
import type { PicksRow, RoundsRow } from '@ghost/store'
import type { GhostClient } from '../ghostclient.js'
import { createFakeHcs } from '../hcs.js'
import { createLogger } from '../log.js'
import { createPicks, PUBLISH_LIMIT_MS, type Claim, type PickDeps, type PickStore, type VerifyResult } from './picks.js'
import { scorePoll, type ResultStore } from './results.js'

const OPEN = new Date('2026-12-05T10:05:00Z')
const CLOSE = new Date('2026-12-05T10:10:00Z')
const GRACE_END = new Date(CLOSE.getTime() + REVEAL_GRACE_SECONDS * 1000)
const ID = 'r-2026-12-05T10:05Z'
const config = { GHOST_ACCOUNT_ID: '0.0.9', ENTRY_FEE_TINYBAR: '50000000', ENTRY_WINDOW_SECONDS: 60 }

function pickRow(over: Partial<PicksRow> = {}): PicksRow {
  return {
    id: 'p1',
    round_id: ID,
    player_account: '0.0.123',
    choice: 'UP',
    payment_tx: '0.0.1@1764929107.000000000',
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

// One kv map and one pick table shared by the picks job and the results job, as in production.
// validate: the topic fake refuses any message the protocol encoder refuses, as the real publisher does.
// score: the closed round is handed to scoring; off by default so picks-only tests never see a settle or void.
function world(rows: PicksRow[], opts: { refund?: GhostClient['refund']; validate?: boolean; score?: boolean } = {}) {
  let now = new Date(OPEN.getTime() + 10_000)
  const data = new Map(rows.map((r) => [r.id, { ...r }]))
  const kv = new Map<string, unknown>()
  const fake = createFakeHcs({ clock: () => now.getTime() })
  const hcs = opts.validate
    ? {
        publish: (topic: 'rounds' | 'ledger', message: Message) => {
          encodeMessage(message)
          return fake.publish(topic, message)
        },
      }
    : fake
  const refundFn = vi.fn<GhostClient['refund']>(opts.refund ?? (async () => ({ tx: 'refund-1' })))
  const ghost = { refund: refundFn } as unknown as Pick<GhostClient, 'refund'>
  const log = createLogger(() => {})
  let verify: PickDeps['verify'] = async (): Promise<VerifyResult> => ({ ok: true, inWindow: true })

  const shared = {
    getKv: async <T = unknown>(key: string) => (kv.has(key) ? (kv.get(key) as T) : null),
    setKv: async (key: string, value: unknown) => {
      kv.set(key, value)
    },
    claim: async (key: string, value: Claim) => {
      if (kv.has(key)) return { inserted: false, value: kv.get(key) as Claim }
      kv.set(key, value)
      return { inserted: true, value }
    },
    setOutcome: async (id: string, outcome: string, refundTx: string | null) => {
      data.set(id, { ...data.get(id)!, outcome, refund_tx: refundTx })
    },
  }
  const pickStore: PickStore = {
    ...shared,
    pending: async () => [...data.values()].filter((r) => r.hcs_seq === null),
    awaitingLedger: async () => [],
    round: async () => ({ id: ID, opens_at: OPEN, closes_at: CLOSE }) as RoundsRow,
    setHcs: async (id, value) => {
      data.set(id, { ...data.get(id)!, hcs_seq: value.hcsSeq, hcs_ts: value.hcsTs })
    },
  }
  const resultStore: ResultStore = {
    ...shared,
    closedUnscored: async (at) =>
      opts.score && at >= CLOSE && !kv.has(`scored:${ID}`)
        ? [{ id: ID, closes_at: CLOSE, void_reason: null, reveal_seq: null, open_quote: null, close_quote: null, plan: null } as unknown as RoundsRow]
        : [],
    unrowedRefunds: async () => [],
    unposted: async () => [...data.values()].filter((r) => r.hcs_seq === null && r.outcome === null && r.refund_tx === null),
    picks: async () => [...data.values()],
    refundOwed: async () => [],
  }
  const picks = createPicks({
    store: pickStore,
    hcs,
    ghost,
    verify: (paymentTx, window) => verify(paymentTx, window),
    recordRevenue: async () => ({ sequence: 1, consensusTimestamp: '1.0' }),
    findSent: async () => null,
    config,
    clock: () => now,
    log,
  })
  return {
    picks,
    refund: refundFn,
    kv,
    data,
    setNow: (t: Date) => {
      now = t
    },
    setVerify: (fn: PickDeps['verify']) => {
      verify = fn
    },
    poll: () =>
      scorePoll({
        store: resultStore,
        hcs,
        ghost,
        revealAt: async () => null,
        entryFeeTinybar: config.ENTRY_FEE_TINYBAR,
        clock: () => now,
        log,
      }),
    sent: () => fake.messages('rounds').filter((m) => m.type === 'pick'),
    results: () => fake.messages('rounds').filter((m) => m.type === 'result'),
  }
}

describe('results job late refunds', () => {
  it('refunds an unposted paid pick once after the grace, and a second poll does nothing', async () => {
    const w = world([pickRow()])
    w.setNow(GRACE_END)
    await w.poll()
    await w.poll()
    expect(w.refund).toHaveBeenCalledTimes(1)
    expect(w.refund).toHaveBeenCalledWith(expect.objectContaining({ reason: 'late_entry' }))
    expect(w.data.get('p1')!.outcome).toBe('late')
    expect(w.kv.get('pick-claim:p1')).toBe('late')
  })

  it('a failed late refund keeps the claim and the next poll refunds once', async () => {
    let calls = 0
    const w = world([pickRow()], {
      refund: async () => {
        calls += 1
        if (calls === 1) throw new Error('ghost down')
        return { tx: 'refund-2' }
      },
    })
    w.setNow(GRACE_END)
    await w.poll()
    expect(w.data.get('p1')!.outcome).toBeNull()
    await w.poll()
    expect(w.refund).toHaveBeenCalledTimes(2)
    expect(w.data.get('p1')).toMatchObject({ outcome: 'late', refund_tx: 'refund-2' })
  })

  it('a pick that picks.ts already published is not refunded late', async () => {
    const w = world([pickRow()])
    await w.picks.tick()
    expect(w.sent()).toHaveLength(1)
    w.setNow(GRACE_END)
    await w.poll()
    expect(w.refund).not.toHaveBeenCalled()
    expect(w.data.get('p1')!.outcome).toBeNull()
  })

  it('a publish claim with no sequence yet is not refunded late before the publish limit', async () => {
    const w = world([pickRow()])
    w.kv.set('pick-claim:p1', 'publish')
    w.setNow(GRACE_END)
    await w.poll()
    expect(w.refund).not.toHaveBeenCalled()
    expect(w.kv.get('pick-claim:p1')).toBe('publish')
  })
})

describe('publish claim with no pick message', () => {
  it('holds the round until the publish limit, then the pick is late and the round is scored', async () => {
    const limit = new Date(GRACE_END.getTime() + PUBLISH_LIMIT_MS)
    const w = world([pickRow()], { score: true })
    w.kv.set('pick-claim:p1', 'publish')

    w.setNow(GRACE_END)
    await w.poll()
    expect(w.results()).toHaveLength(0)
    expect(w.kv.has('scored:' + ID)).toBe(false)

    w.setNow(new Date(limit.getTime() - 1_000))
    await w.poll()
    expect(w.results()).toHaveLength(0)
    expect(w.refund).not.toHaveBeenCalled()

    w.setNow(limit)
    await w.poll()
    expect(w.refund).toHaveBeenCalledTimes(1)
    expect(w.data.get('p1')!.outcome).toBe('late')
    expect(w.results()).toHaveLength(1)
    expect(w.kv.get('scored:' + ID)).toBe(true)
  })
})

describe('picks job and results job racing on one pick', () => {
  it('results claims late while picks verifies past the deadline: one refund, nothing published', async () => {
    const w = world([pickRow()])
    w.setNow(new Date(GRACE_END.getTime() - 1_000))
    w.setVerify(async () => {
      w.setNow(GRACE_END)
      await w.poll()
      return { ok: true, inWindow: true }
    })
    await w.picks.tick()
    expect(w.sent()).toHaveLength(0)
    expect(w.refund).toHaveBeenCalledTimes(1)
    expect(w.data.get('p1')!.outcome).toBe('late')
  })

  it('picks publishes before the grace, then results leaves it alone: one publish, no refund', async () => {
    const w = world([pickRow()])
    await w.picks.tick()
    w.setNow(GRACE_END)
    await w.poll()
    await w.picks.tick()
    expect(w.sent()).toHaveLength(1)
    expect(w.refund).not.toHaveBeenCalled()
  })

  it('results claims late first, then picks sees the claim: one refund, nothing published', async () => {
    const w = world([pickRow()])
    w.setNow(GRACE_END)
    await w.poll()
    await w.picks.tick()
    expect(w.sent()).toHaveLength(0)
    expect(w.refund).toHaveBeenCalledTimes(1)
    expect(w.data.get('p1')!.outcome).toBe('late')
  })
})

describe('free pick the protocol refuses', () => {
  it('is claimed late before the grace, so the round still scores with a result on the rounds topic', async () => {
    const w = world([pickRow({ id: 'p50', payment_tx: 'free-p50' })], { validate: true, score: true })
    await w.picks.tick()
    expect(w.kv.get('pick-claim:p50')).toBe('late')
    expect(w.data.get('p50')!.outcome).toBe('late')

    w.setNow(GRACE_END)
    await w.poll()
    expect(w.sent()).toHaveLength(0)
    expect(w.refund).not.toHaveBeenCalled()
    expect(w.results()).toHaveLength(1)
    expect(w.kv.get('scored:' + ID)).toBe(true)
  })
})
