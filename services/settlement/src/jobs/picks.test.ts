import { describe, expect, it, vi } from 'vitest'
import type { PicksRow, RoundsRow } from '@ghost/store'
import type { GhostClient } from '../ghostclient.js'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import { encodeMessage } from '@ghost/protocol/messages'
import type { Message } from '@ghost/protocol/types'
import { createFakeHcs, type HcsPublisher } from '../hcs.js'
import { createLogger } from '../log.js'
import { runScheduler, type Lease } from '../rounds.js'
import {
  createPicks,
  findRoundsSent,
  PUBLISH_LIMIT_MS,
  type Claim,
  type Hcs,
  type PickDeps,
  type PickStore,
  type VerifyResult,
} from './picks.js'

const OPEN = new Date('2026-12-05T10:05:00Z')
const config = { GHOST_ACCOUNT_ID: '0.0.9', ENTRY_FEE_TINYBAR: '50000000', ENTRY_WINDOW_SECONDS: 60 }
const WINDOW_END = new Date(OPEN.getTime() + 60_000)
const DEADLINE = new Date(WINDOW_END.getTime() + REVEAL_GRACE_SECONDS * 1000)
const PAID = '0.0.1@1764929110.000000000'
type Fake = ReturnType<typeof createFakeHcs>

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
    payment_tx: PAID,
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
  hcsOver?: (fake: Fake) => Pick<HcsPublisher, 'publish'>
} = {}) {
  let now = new Date(OPEN.getTime() + 10_000)
  const rows = new Map<string, PicksRow>((opts.rows ?? []).map((r) => [r.id, r]))
  const kv = new Map<string, unknown>()
  const fake = createFakeHcs({ clock: () => now.getTime() })
  const hcs = opts.hcsOver?.(fake) ?? fake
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
    sent: () => fake.messages('rounds').filter((m) => m.type === 'pick'),
  }
}

// Refuses any message the protocol encoder refuses, as the real publisher does.
const validating = (fake: Fake): Pick<HcsPublisher, 'publish'> => ({
  publish: (topic, message: Message) => {
    encodeMessage(message)
    return fake.publish(topic, message)
  },
})

describe('picks job', () => {
  it('never publishes a free dev pick, which has no transaction id to cite, and writes no ledger entry', async () => {
    const h = harness({ rows: [row({ payment_tx: 'free-abc' })] })
    await h.engine.tick()
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.kv.get('pick-claim:p1')).toBe('late')
    expect(h.rows.get('p1')!.outcome).toBe('late')
    expect(h.verify).not.toHaveBeenCalled()
    expect(h.recordRevenue).not.toHaveBeenCalled()
  })

  it('publishes a paid pick once, writing its sequence and the ledger', async () => {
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
      paymentTx: PAID,
    })
    expect(h.setHcsCalls.at(-1)).toEqual(['p1', { hcsSeq: '1', hcsTs: expect.stringMatching(/^\d+\.\d{9}$/), ledgerSeq: '7' }])
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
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
    const h = harness({ rows: [row({ id: 'p3', payment_tx: '0.0.1@1764929101.000000000' })], revenue })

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
      rows: [row({ id: 'p5', payment_tx: '0.0.1@1764929102.000000000' })],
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
      rows: [row({ id: 'p9', payment_tx: '0.0.1@1764929104.000000000' })],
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
      rows: [row({ id: 'p6', payment_tx: '0.0.1@1764929103.000000000' })],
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
    const h = harness({ rows: [row({ id: 'p7', payment_tx: 'free-p7', created_at: new Date(WINDOW_END.getTime() + 1) })] })
    await h.engine.tick()

    expect(h.sent()).toHaveLength(0)
    expect(h.rows.get('p7')!.outcome).toBe('late')
  })

  it('stops calling verify after the publish deadline and rejects a paid pick it cannot verify', async () => {
    const verify = vi.fn(async (): Promise<VerifyResult> => {
      throw new Error('mirror 503')
    })
    const h = harness({ rows: [row({ id: 'p10', payment_tx: '0.0.1@1764929105.000000000' })], verify })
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
      rows: [row({ id: 'p14', payment_tx: '0.0.1@1764929107.000000000' })],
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
    const h = harness({ rows: [row({ id: 'p11', payment_tx: 'free-p11', created_at: new Date(OPEN.getTime() + 5_000) })] })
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
      rows: [row({ id: 'p13', payment_tx: '0.0.1@1764929106.000000000' })],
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
      rows: [row({ id: 'p20' })],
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
    const h = harness({ rows: [row({ id: 'p22', payment_tx: '0.0.1@1764929107.000000000' })] })
    h.kv.set('pick-claim:p22', 'late')
    await h.engine.tick()
    expect(h.sent()).toHaveLength(0)
    expect(h.refund).toHaveBeenCalledTimes(1)
    expect(h.rows.get('p22')!.outcome).toBe('late')
  })

  it('a late claim on a free pick publishes nothing and sets outcome late without a refund', async () => {
    const h = harness({ rows: [row({ id: 'p23', payment_tx: 'free-p23' })] })
    h.kv.set('pick-claim:p23', 'late')
    await h.engine.tick()
    expect(h.sent()).toHaveLength(0)
    expect(h.refund).not.toHaveBeenCalled()
    expect(h.rows.get('p23')!.outcome).toBe('late')
  })
})

describe('pick messages the protocol refuses', () => {
  it('claims a free pick late without publishing it, and still publishes a paid pick', async () => {
    const free = harness({ rows: [row({ id: 'p30', payment_tx: 'free-p30' })], hcsOver: validating })
    await free.engine.tick()
    expect(free.sent()).toHaveLength(0)
    expect(free.kv.get('pick-claim:p30')).toBe('late')
    expect(free.rows.get('p30')!.outcome).toBe('late')
    expect(free.refund).not.toHaveBeenCalled()

    const paid = harness({ rows: [row({ id: 'p31', payment_tx: PAID })], hcsOver: validating })
    await paid.engine.tick()
    expect(paid.sent()).toHaveLength(1)
    expect(paid.kv.get('pick-claim:p31')).toBe('publish')
  })

  it('sends a publish claim from an older run before the publish limit, and never after it', async () => {
    const before = harness({ rows: [row({ id: 'p42', payment_tx: PAID })] })
    before.kv.set('pick-claim:p42', 'publish')
    before.setNow(new Date(DEADLINE.getTime() + PUBLISH_LIMIT_MS - 1_000))
    await before.engine.tick()
    expect(before.sent()).toHaveLength(1)

    const after = harness({ rows: [row({ id: 'p43', payment_tx: PAID })] })
    after.kv.set('pick-claim:p43', 'publish')
    after.setNow(new Date(DEADLINE.getTime() + PUBLISH_LIMIT_MS))
    await after.engine.tick()
    expect(after.sent()).toHaveLength(0)
    expect(after.kv.has('pick-attempt:p43')).toBe(false)
  })
})

describe('publish retries wait out the Mirror lag', () => {
  it('does not send again while the Mirror has not shown a publish that threw after submit', async () => {
    let throwAfterSubmit = true
    let shown = false
    const h = harness({
      rows: [row({ id: 'p40', payment_tx: PAID })],
      hcsOver: (fake) => ({
        publish: async (topic, message) => {
          const receipt = await fake.publish(topic, message)
          if (throwAfterSubmit) {
            throwAfterSubmit = false
            throw new Error('receipt lost')
          }
          return receipt
        },
      }),
      findSent: async () => (shown ? { hcsSeq: '1', hcsTs: null } : null),
    })
    const t0 = new Date(OPEN.getTime() + 10_000)
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)

    h.setNow(new Date(t0.getTime() + 1_000))
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)

    h.setNow(new Date(t0.getTime() + 59_000))
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    expect(h.rows.get('p40')!.hcs_seq).toBeNull()

    shown = true
    h.setNow(new Date(t0.getTime() + 61_000))
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    expect(h.rows.get('p40')!.hcs_seq).toBe('1')
  })

  it('sends again only after the lag when the Mirror never shows the first send', async () => {
    let throwAfterSubmit = true
    const h = harness({
      rows: [row({ id: 'p41', payment_tx: PAID })],
      hcsOver: (fake) => ({
        publish: async (topic, message) => {
          const receipt = await fake.publish(topic, message)
          if (throwAfterSubmit) {
            throwAfterSubmit = false
            throw new Error('receipt lost')
          }
          return receipt
        },
      }),
    })
    const t0 = new Date(OPEN.getTime() + 10_000)
    await h.engine.tick()
    h.setNow(new Date(t0.getTime() + 59_000))
    await h.engine.tick()
    expect(h.sent()).toHaveLength(1)
    h.setNow(new Date(t0.getTime() + 61_000))
    await h.engine.tick()
    expect(h.sent()).toHaveLength(2)
  })
})

describe('findRoundsSent', () => {
  const MIRROR = 'https://mirror.test'
  const TOPIC = '0.0.50'
  const PATH = `/api/v1/topics/${TOPIC}/messages`
  const cfg = { MIRROR_NODE_URL: MIRROR, TOPIC_ROUNDS: TOPIC }
  const round = { id: 'r-2026-12-05T10:05Z', opens_at: OPEN }
  const since = Math.floor(OPEN.getTime() / 1000)
  const b64 = (body: unknown) => Buffer.from(JSON.stringify(body)).toString('base64')
  const rec = (sequence: number, body: unknown) => ({
    sequence_number: sequence,
    consensus_timestamp: `${since + sequence}.000000000`,
    message: b64(body),
  })
  const pick = (over: Record<string, unknown> = {}) => ({
    v: 1,
    type: 'pick',
    id: round.id,
    player: '0.0.123',
    choice: 'UP',
    paymentTx: PAID,
    ...over,
  })
  const mirror = (...pages: unknown[]) => {
    const fetch = vi.fn<(url: string) => Promise<Response>>(async () => new Response(JSON.stringify(pages.shift()), { status: 200 }))
    return { fetch, ctx: { config: cfg, fetch: fetch as unknown as typeof globalThis.fetch } }
  }

  it('finds the pick message and scans from the round open', async () => {
    const m = mirror({ messages: [rec(3, { v: 1, type: 'quote', id: round.id }), rec(7, pick())], links: { next: null } })
    expect(await findRoundsSent(m.ctx, round, PAID)).toEqual({ hcsSeq: '7', hcsTs: `${since + 7}.000000000` })
    expect(m.fetch.mock.calls[0]![0]).toBe(`${MIRROR}${PATH}?order=asc&limit=100&timestamp=gte:${since}.000000000`)
  })

  it('returns null when the topic has no pick for this round and payment', async () => {
    const m = mirror({ messages: [rec(3, { v: 1, type: 'quote', id: round.id })], links: { next: null } })
    expect(await findRoundsSent(m.ctx, round, PAID)).toBeNull()
  })

  it('ignores a pick for another round or another payment', async () => {
    const m = mirror({
      messages: [rec(4, pick({ id: 'r-2026-12-05T10:06Z' })), rec(5, pick({ paymentTx: '0.0.1@1764929111.000000000' }))],
      links: { next: null },
    })
    expect(await findRoundsSent(m.ctx, round, PAID)).toBeNull()
  })

  it('ignores a record whose payload is not base64 JSON', async () => {
    const m = mirror({ messages: [{ sequence_number: 2, consensus_timestamp: '1.0', message: '%%%' }], links: { next: null } })
    expect(await findRoundsSent(m.ctx, round, PAID)).toBeNull()
  })

  it('follows a next link on the same topic to a later page', async () => {
    const m = mirror(
      { messages: [rec(2, { v: 1, type: 'quote', id: round.id })], links: { next: `${PATH}?sequencenumber=gt:2&limit=100` } },
      { messages: [rec(9, pick())], links: { next: null } },
    )
    expect(await findRoundsSent(m.ctx, round, PAID)).toEqual({ hcsSeq: '9', hcsTs: `${since + 9}.000000000` })
    expect(m.fetch).toHaveBeenCalledTimes(2)
  })

  it('refuses a next link that leaves the Mirror origin', async () => {
    const m = mirror({ messages: [], links: { next: `https://evil.test${PATH}?sequencenumber=gt:2` } })
    await expect(findRoundsSent(m.ctx, round, PAID)).rejects.toThrow('leaves the rounds topic')
    expect(m.fetch).toHaveBeenCalledTimes(1)
  })

  it('refuses a next link that leaves the rounds topic path', async () => {
    const m = mirror({ messages: [], links: { next: '/api/v1/topics/0.0.99/messages?sequencenumber=gt:2' } })
    await expect(findRoundsSent(m.ctx, round, PAID)).rejects.toThrow('leaves the rounds topic')
  })

  it('throws on a Mirror error so the caller waits instead of sending again', async () => {
    const fetch = vi.fn(async () => new Response('down', { status: 503 }))
    await expect(
      findRoundsSent({ config: cfg, fetch: fetch as unknown as typeof globalThis.fetch }, round, PAID),
    ).rejects.toThrow('503')
  })
})
