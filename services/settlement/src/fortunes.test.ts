import { describe, expect, it, vi } from 'vitest'
import type { FortunesRow } from '@ghost/store'
import { listDueFortunes } from '@ghost/store/fortunes'
import type { GhostClient } from './ghostclient.js'
import { TooEarlyError } from './ghostclient.js'
import { createFakeHcs } from './hcs.js'
import { createFortunes, scoreFortune, type FortuneStore } from './fortunes.js'
import fortunes from './jobs/fortunes.js'
import { runScheduler } from './rounds.js'
import type { PaymentResult } from './payments.js'
import type { Quote } from './uniswap.js'

vi.mock('./rounds.js', () => ({ runScheduler: vi.fn() }))
vi.mock('@ghost/store/fortunes', () => ({ listDueFortunes: vi.fn(async () => []) }))
vi.mock('./hcs.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./hcs.js')>()),
  createHcsPublisher: vi.fn(() => ({ publish: vi.fn() })),
}))

const DEADLINE = new Date('2026-12-06T10:07:31Z')
const GRACE_MS = 600_000
const config = { GHOST_ACCOUNT_ID: '0.0.9', FORTUNE_FEE_TINYBAR: '100000000', QUOTE_CHAIN_ID: 1 }
const ID = 'f-1a2b3c4d'
const PAID: PaymentResult = { ok: true, payer: '0.0.42', amountTinybar: '100000000', consensusTimestamp: '1', inWindow: true }

const quoteOk: Quote = {
  quoteId: 'q1',
  chainId: 1,
  amountIn: '1000000000000000000',
  amountOut: '3380120000',
  requestedAt: '2026-12-06T10:07:31Z',
  raw: {},
}

function revealed(plan: Record<string, unknown>) {
  return { id: ID, plan, salt: 'salt', sequence: 5, consensusTimestamp: '1765015700.000000000' }
}

const goodPlan = { asset: 'ETH', cmp: 'lt', threshold: '3400.00', deadline: DEADLINE.toISOString(), text: 'x' }

function row(over: Partial<FortunesRow> = {}): FortunesRow {
  return {
    id: ID,
    buyer_account: '0.0.42',
    payment_tx: '0.0.42@1765015651.000000000',
    created_at: new Date('2026-12-05T10:07:31Z'),
    commit_seq: '10',
    commit_ts: null,
    deadline: DEADLINE,
    status: 'sealed',
    claim_json: null,
    reveal_seq: null,
    result_seq: null,
    close_quote: null,
    outcome: null,
    ...over,
  }
}

function harness(opts: {
  rows?: FortunesRow[]
  quote?: () => Promise<Quote>
  reveal?: () => Promise<ReturnType<typeof revealed>>
  verify?: () => Promise<PaymentResult>
} = {}) {
  let now = new Date(DEADLINE.getTime())
  const rows = opts.rows ?? [row()]
  const kv = new Map<string, unknown>()
  const base = createFakeHcs({ clock: () => now.getTime() })
  // The indexer applies an ok or void result to the fortune row, which drops it from the due list.
  const hcs: typeof base = {
    ...base,
    publish: async (topic, message) => {
      const receipt = await base.publish(topic, message)
      if (message.type === 'result') {
        const r = rows.find((x) => x.id === message.id)
        if (r && message.status === 'void') r.outcome = 'void'
        if (r && 'hit' in message) r.outcome = message.hit ? 'hit' : 'miss'
      }
      return receipt
    },
  }
  const log = { warn: vi.fn(), error: vi.fn() }

  // A repo fake: any write to the fortunes table throws, the engine must only use HCS and kv.
  const fortunesWrite = () => {
    throw new Error('fortunes write attempted')
  }
  const store: FortuneStore & { update: () => never; insert: () => never } = {
    due: async (at) => rows.filter((r) => r.outcome === null && r.deadline !== null && r.deadline.getTime() <= at.getTime()),
    getKv: async <T>(key: string) => (kv.get(key) as T | undefined) ?? null,
    setKv: async (key, value) => {
      kv.set(key, value)
    },
    update: fortunesWrite,
    insert: fortunesWrite,
  }

  const quote = vi.fn(opts.quote ?? (async () => quoteOk))
  const reveal = vi.fn(opts.reveal ?? (async () => revealed(goodPlan)))
  const verify = vi.fn(opts.verify ?? (async (): Promise<PaymentResult> => PAID))
  const recordRevenue = vi.fn(async () => ({ sequence: 9, consensusTimestamp: '1' }))

  const engine = createFortunes({
    store,
    quote: quote as never,
    ghost: { revealFortune: reveal } as unknown as Pick<GhostClient, 'revealFortune'>,
    hcs,
    verify,
    recordRevenue,
    config,
    clock: () => now,
    log,
  })

  return {
    engine,
    hcs,
    rows,
    quote,
    reveal,
    verify,
    recordRevenue,
    log,
    kv,
    setNow(ms: number) {
      now = new Date(ms)
    },
    tick: () => engine.tick(),
  }
}

const at = (ms: number) => DEADLINE.getTime() + ms

describe('scoreFortune', () => {
  it('equal price and threshold is not a hit for lt or gt', () => {
    expect(scoreFortune({ cmp: 'lt', threshold: '3400.00' }, '3400.00').hit).toBe(false)
    expect(scoreFortune({ cmp: 'gt', threshold: '3400.00' }, '3400.00').hit).toBe(false)
  })

  it('one unit below the threshold is a hit for lt', () => {
    expect(scoreFortune({ cmp: 'lt', threshold: '3400.00' }, '3399.99').hit).toBe(true)
    expect(scoreFortune({ cmp: 'lt', threshold: '3400.00' }, '3400.01').hit).toBe(false)
  })

  it('returns the close price with the hit', () => {
    expect(scoreFortune({ cmp: 'gt', threshold: '3000' }, '3380.12')).toEqual({ hit: true, price: '3380.12' })
  })
})

describe('fortune deadline job', () => {
  it('makes no quote or reveal call before the deadline', async () => {
    const h = harness()
    h.setNow(at(-1000))
    await h.tick()
    expect(h.quote).not.toHaveBeenCalled()
    expect(h.reveal).not.toHaveBeenCalled()
  })

  it('publishes the close quote and the ok result, records revenue once, and processes the fortune once', async () => {
    const h = harness()
    h.setNow(at(0))
    await h.tick()
    expect(h.quote).toHaveBeenCalledTimes(1)
    expect(h.quote).toHaveBeenCalledWith({ chainId: 1, amountIn: '1000000000000000000' }, { priority: 'score' })
    expect(h.reveal).toHaveBeenCalledTimes(1)
    const rounds = h.hcs.messages('rounds')
    expect(rounds).toContainEqual(expect.objectContaining({ type: 'quote', id: ID, phase: 'close', amountOut: '3380120000' }))
    expect(rounds).toContainEqual({ v: 1, type: 'result', id: ID, status: 'ok', hit: true, price: '3380.12' })
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
    expect(h.recordRevenue).toHaveBeenCalledWith({ amountTinybar: '100000000', payer: '0.0.42', tx: row().payment_tx, ref: ID })

    h.setNow(at(15_000))
    await h.tick()
    h.setNow(at(30_000))
    await h.tick()
    expect(h.quote).toHaveBeenCalledTimes(1)
    expect(h.reveal).toHaveBeenCalledTimes(1)
    expect(h.hcs.messages('rounds')).toHaveLength(rounds.length)
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
  })

  it('keeps a fortune pending on a 425 and reveals on the next poll', async () => {
    let early = true
    const reveal = async () => {
      if (early) throw new TooEarlyError()
      return revealed(goodPlan)
    }
    const h = harness({ reveal })
    h.setNow(at(0))
    await h.tick()
    expect(h.hcs.messages('rounds')).toHaveLength(1)
    expect(h.log.error).toHaveBeenCalledOnce()

    early = false
    h.setNow(at(15_000))
    await h.tick()
    expect(h.quote).toHaveBeenCalledTimes(1)
    expect(h.reveal).toHaveBeenCalledTimes(2)
    expect(h.hcs.messages('rounds')).toContainEqual({ v: 1, type: 'result', id: ID, status: 'ok', hit: true, price: '3380.12' })
  })

  it('a failed close quote publishes a void quote_unavailable, reveals once, and no ok result', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('uniswap down')) })
    h.setNow(at(0))
    await h.tick()
    h.setNow(at(15_000))
    await h.tick()
    const rounds = h.hcs.messages('rounds')
    expect(rounds).toEqual([{ v: 1, type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' }])
    expect(h.reveal).toHaveBeenCalledTimes(1)
    expect(h.quote).toHaveBeenCalledTimes(1)
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
  })

  it('a failed close quote keeps the fortune due when the first reveal throws, then voids and pays once', async () => {
    let early = true
    const h = harness({
      quote: async () => Promise.reject(new Error('uniswap down')),
      reveal: async () => {
        if (early) throw new TooEarlyError()
        return revealed(goodPlan)
      },
    })
    h.setNow(at(0))
    await h.tick()
    expect(h.hcs.messages('rounds')).toEqual([])
    expect(h.rows[0]?.outcome).toBeNull()
    expect(h.recordRevenue).not.toHaveBeenCalled()

    early = false
    h.setNow(at(15_000))
    await h.tick()
    expect(h.hcs.messages('rounds')).toEqual([{ v: 1, type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' }])
    expect(h.rows[0]?.outcome).toBe('void')
    expect(h.reveal).toHaveBeenCalledTimes(2)
    expect(h.quote).toHaveBeenCalledTimes(1)
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)

    h.setNow(at(30_000))
    await h.tick()
    expect(h.reveal).toHaveBeenCalledTimes(2)
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
  })

  it('a failed close quote with no reveal by the grace period voids missing_reveal, not quote_unavailable', async () => {
    const h = harness({
      quote: async () => Promise.reject(new Error('uniswap down')),
      reveal: async () => {
        throw new TooEarlyError()
      },
    })
    h.setNow(at(GRACE_MS - 1000))
    await h.tick()
    expect(h.hcs.messages('rounds')).toEqual([])

    h.setNow(at(GRACE_MS))
    await h.tick()
    expect(h.hcs.messages('rounds')).toEqual([{ v: 1, type: 'result', id: ID, status: 'void', reason: 'missing_reveal' }])
    expect(h.recordRevenue).not.toHaveBeenCalled()
  })

  it('voids missing_reveal only at deadline plus the grace period', async () => {
    const h = harness({
      reveal: async () => {
        throw new TooEarlyError()
      },
    })
    h.setNow(at(GRACE_MS - 1000))
    await h.tick()
    expect(h.hcs.messages('rounds').filter((m) => m.type === 'result')).toEqual([])

    h.setNow(at(GRACE_MS))
    await h.tick()
    expect(h.hcs.messages('rounds')).toContainEqual({ v: 1, type: 'result', id: ID, status: 'void', reason: 'missing_reveal' })
    const reveals = h.reveal.mock.calls.length

    h.setNow(at(GRACE_MS + 15_000))
    await h.tick()
    expect(h.reveal.mock.calls.length).toBe(reveals)
    expect(h.recordRevenue).not.toHaveBeenCalled()
  })

  it.each([
    ['an unknown cmp', { ...goodPlan, cmp: 'eq' }],
    ['a threshold with a thousands separator', { ...goodPlan, threshold: '3,400' }],
  ])('voids a revealed plan with %s as missing_reveal and stops polling', async (_name, plan) => {
    const h = harness({ reveal: async () => revealed(plan) })
    h.setNow(at(0))
    await h.tick()
    h.setNow(at(15_000))
    await h.tick()
    h.setNow(at(30_000))
    await h.tick()
    expect(h.hcs.messages('rounds').filter((m) => m.type === 'result')).toEqual([
      { v: 1, type: 'result', id: ID, status: 'void', reason: 'missing_reveal' },
    ])
    expect(h.reveal).toHaveBeenCalledTimes(1)
    expect(h.quote).toHaveBeenCalledTimes(1)
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
    expect(h.log.error).not.toHaveBeenCalled()
  })

  it('publishes no revenue until the payment verifies, then exactly one entry', async () => {
    let paid = false
    const h = harness({
      verify: async () => (paid ? PAID : { ok: false, reason: 'not_found' }),
    })
    h.setNow(at(0))
    await h.tick()
    h.setNow(at(15_000))
    await h.tick()
    expect(h.recordRevenue).not.toHaveBeenCalled()

    paid = true
    h.setNow(at(30_000))
    await h.tick()
    h.setNow(at(45_000))
    await h.tick()
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
  })

  it('records revenue that verifies after the ok result has taken the fortune off the due list', async () => {
    let paid = false
    const h = harness({ verify: async () => (paid ? PAID : { ok: false, reason: 'not_found' }) })
    h.setNow(at(0))
    await h.tick()
    expect(h.rows[0]?.outcome).toBe('hit')
    expect(h.recordRevenue).not.toHaveBeenCalled()

    paid = true
    h.setNow(at(15_000))
    await h.tick()
    h.setNow(at(30_000))
    await h.tick()
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
    expect(h.verify).toHaveBeenCalledTimes(2)
  })

  it('retries payment verification after a Mirror error and records revenue once', async () => {
    let calls = 0
    const h = harness({
      verify: async () => {
        calls += 1
        if (calls === 1) throw new Error('mirror 503')
        return PAID
      },
    })
    h.setNow(at(0))
    await h.tick()
    expect(h.recordRevenue).not.toHaveBeenCalled()
    expect(h.log.error).toHaveBeenCalledOnce()

    h.setNow(at(15_000))
    await h.tick()
    h.setNow(at(30_000))
    await h.tick()
    expect(h.recordRevenue).toHaveBeenCalledTimes(1)
  })

  it('never writes the fortunes table', async () => {
    const h = harness()
    h.setNow(at(0))
    await expect(h.tick()).resolves.toBeUndefined()
    expect(h.log.error).not.toHaveBeenCalled()
  })
})

describe('fortune job wrapper', () => {
  type Opts = Parameters<typeof runScheduler>[0]
  const start = (clock: () => Date, pool: unknown = { connect: vi.fn(), query: vi.fn(async () => ({ rows: [] })) }) =>
    fortunes.start({
      config: { GHOST_URL: 'https://ghost.test', INTERNAL_TOKEN: 'token', MIRROR_NODE_URL: 'https://mirror.test' },
      log: { warn: vi.fn(), error: vi.fn(), info: vi.fn() },
      clock,
      fetch: vi.fn(),
      pool: () => pool,
      close: async () => {},
    } as never)

  it('ticks the engine at most once per 15 s', async () => {
    let captured: Opts | undefined
    vi.mocked(runScheduler).mockImplementation((opts) => {
      captured = opts
      return async () => {}
    })
    let now = Date.parse('2026-12-06T10:00:00Z')
    await start(() => new Date(now))
    vi.mocked(listDueFortunes).mockClear()

    await captured!.tick()
    expect(listDueFortunes).toHaveBeenCalledTimes(1)
    now += 5_000
    await captured!.tick()
    now += 9_999
    await captured!.tick()
    expect(listDueFortunes).toHaveBeenCalledTimes(1)
    now += 1
    await captured!.tick()
    expect(listDueFortunes).toHaveBeenCalledTimes(2)
  })

  it('takes the advisory lock on its own key and returns no lease when it is held', async () => {
    let captured: Opts | undefined
    vi.mocked(runScheduler).mockImplementation((opts) => {
      captured = opts
      return async () => {}
    })
    const query = vi.fn(async (sql: string) => (sql.includes('pg_try_advisory_lock') ? { rows: [{ ok: true }] } : { rows: [] }))
    const release = vi.fn()
    const pool = { connect: vi.fn(async () => ({ query, release })) }
    await start(() => new Date(), pool)

    const lease = await captured!.lock()
    expect(query.mock.calls[0]?.[0]).toContain("hashtext('ghost-race-fortunes')")
    expect(lease).not.toBeNull()

    query.mockResolvedValueOnce({ rows: [{ ok: false }] })
    expect(await captured!.lock()).toBeNull()
    expect(release).toHaveBeenCalledOnce()
  })
})
