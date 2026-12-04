import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pool, PoolClient } from 'pg'
import type { Message, RaceId } from '@ghost/protocol/types'
import { GhostError } from './ghostclient.js'
import type { HcsPublisher } from './hcs.js'
import { createLogger } from './log.js'
import { createRounds, roundIdAt, runScheduler, scheduleFor, tryLock, type RoundDeps } from './rounds.js'

const ID = 'r-2026-12-05T10:05Z' as RaceId
const at = (hms: string) => new Date(`2026-12-05T${hms}Z`)
const OPEN = at('10:05:00')
const CLOSE = at('10:10:00')

type Input = { id: string }

function harness(
  opts: { commit?: (input: Input) => Promise<unknown>; quote?: () => Promise<unknown>; publish?: HcsPublisher['publish'] } = {},
) {
  let now = at('10:03:00')
  const store = new Map<string, unknown>()
  const messages: Message[] = []
  let quotes = 0
  const commit = vi.fn<(input: Input) => Promise<unknown>>(opts.commit ?? (async () => ({})))
  const reveal = vi.fn<(input: Input) => Promise<unknown>>(async () => ({}))
  const quote = vi.fn(
    opts.quote ??
      (async () => {
        quotes += 1
        return {
          quoteId: `q${quotes}`,
          chainId: 1,
          amountIn: '1000000000000000000',
          amountOut: '3412550000',
          requestedAt: now.toISOString().replace(/\.\d{3}Z$/, 'Z'),
          raw: {},
        }
      }),
  )
  const hcs = {
    publish: vi.fn(
      opts.publish ??
        (async (_topic: string, message: Message) => {
          messages.push(message)
          return { sequence: messages.length, consensusTimestamp: '1764929110.000000000' }
        }),
    ),
  }
  const deps: RoundDeps = {
    kv: {
      get: async <T>(key: string) => (store.has(key) ? (store.get(key) as T) : null),
      set: async (key, value) => {
        store.set(key, value)
      },
    },
    ghost: { commit, reveal } as unknown as RoundDeps['ghost'],
    uniswap: { quote } as unknown as RoundDeps['uniswap'],
    hcs: hcs as unknown as HcsPublisher,
    clock: () => now,
    log: createLogger(() => {}),
    chainId: 1,
  }
  const rounds = createRounds(deps)
  // Tick at a wall-clock time; only this round's calls are returned, other rounds share the loop.
  const tickAt = async (hms: string) => {
    now = at(hms)
    await rounds.tick()
  }
  const own = (m: Message) => 'id' in m && m.id === ID
  return {
    store,
    commit,
    reveal,
    quote,
    hcs,
    tickAt,
    messages: () => messages.filter(own),
    results: () => messages.filter(own).filter((m) => m.type === 'result'),
    commitCalls: () => commit.mock.calls.filter(([input]) => input.id === ID),
    revealCalls: () => reveal.mock.calls.filter(([input]) => input.id === ID),
  }
}

describe('roundIdAt and scheduleFor', () => {
  it('floors to the 5-minute boundary at or before the instant', () => {
    expect(roundIdAt(at('10:07:30'))).toBe('r-2026-12-05T10:05Z')
    expect(roundIdAt(at('10:05:00'))).toBe('r-2026-12-05T10:05Z')
    expect(roundIdAt(at('10:04:59'))).toBe('r-2026-12-05T10:00Z')
  })

  it('derives seal, open, close and entry times from the round id', () => {
    const times = scheduleFor(ID)
    expect(times.commitAt).toEqual(at('10:04:00'))
    expect(times.openAt).toEqual(OPEN)
    expect(times.closeAt).toEqual(CLOSE)
    expect(times.entryClosesAt).toEqual(at('10:06:00'))
  })

  it('rejects a misaligned or malformed round id', () => {
    expect(() => scheduleFor('r-2026-12-05T10:07Z' as RaceId)).toThrow(/not aligned/)
    expect(() => scheduleFor('r-banana' as RaceId)).toThrow(/invalid round id/)
  })
})

describe('round steps', () => {
  it('commits once at openAt minus 60 s with opensAt and closesAt', async () => {
    const h = harness()
    await h.tickAt('10:03:59')
    expect(h.commitCalls()).toHaveLength(0)
    await h.tickAt('10:04:00')
    await h.tickAt('10:04:30')
    expect(h.commitCalls()).toHaveLength(1)
    expect(h.commitCalls()[0]?.[0]).toEqual({
      game: 'race',
      id: ID,
      opensAt: '2026-12-05T10:05:00Z',
      closesAt: '2026-12-05T10:10:00Z',
    })
  })

  it('takes the open quote at T0 and the close quote at T0+300 s', async () => {
    const h = harness()
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    await h.tickAt('10:09:59')
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(1)
    await h.tickAt('10:10:00')
    const quotes = h.messages().filter((m) => m.type === 'quote')
    expect(quotes.map((m) => m.type === 'quote' && m.phase)).toEqual(['open', 'close'])
    expect(quotes[0]).toMatchObject({ v: 1, id: ID, tokenIn: 'WETH', tokenOut: 'USDC' })
    expect(quotes[1]).toMatchObject({ phase: 'close' })
    expect(h.quote).toHaveBeenCalledWith({ chainId: 1, amountIn: '1000000000000000000' }, { priority: 'score' })
  })

  it('never reveals before closeAt and reveals at closeAt', async () => {
    const h = harness()
    for (const hms of ['10:04:00', '10:05:00', '10:09:59']) await h.tickAt(hms)
    expect(h.revealCalls()).toHaveLength(0)
    await h.tickAt('10:10:00')
    expect(h.revealCalls()).toHaveLength(1)
    expect(h.reveal).toHaveBeenCalledWith({ game: 'race', id: ID })
  })

  it('skips a step already recorded, so a restart after commit does not commit again', async () => {
    const h = harness()
    h.store.set(`round:${ID}`, { commit: true })
    await h.tickAt('10:04:00')
    expect(h.commitCalls()).toHaveLength(0)
    expect(h.messages()).toHaveLength(0)
  })

  it('counts a receipt with null consensusTimestamp as published and does not publish twice', async () => {
    const h = harness({
      publish: async (_topic, message) => {
        if (message.type === 'quote') return { sequence: 7, consensusTimestamp: null as unknown as string }
        return { sequence: 8, consensusTimestamp: '1.0' }
      },
    })
    await h.tickAt('10:05:00')
    await h.tickAt('10:06:00')
    await h.tickAt('10:07:00')
    expect(h.hcs.publish.mock.calls.filter(([, m]) => m.type === 'quote' && m.id === ID)).toHaveLength(1)
  })
})

describe('failure paths', () => {
  it('voids once on a quote failure at open, flags the refund, and still reveals at closeAt', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('NO_ROUTE')) })
    await h.tickAt('10:05:00')
    expect(h.results()).toEqual([{ v: 1, type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' }])
    expect(h.store.get(`refund-needed:${ID}`)).toBe('void_round')
    expect(h.store.get(`scored:${ID}`)).toBe(true)
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(0)

    await h.tickAt('10:10:00')
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(0)
    expect(h.revealCalls()).toHaveLength(1)
  })

  it('publishes exactly one result over repeated polls past closeAt plus the reveal grace', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('TIMEOUT')) })
    await h.tickAt('10:05:00')
    for (const hms of ['10:06:00', '10:07:00', '10:08:00', '10:10:00', '10:21:00']) await h.tickAt(hms)
    expect(h.results()).toHaveLength(1)
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(0)
  })

  it('voids with ghost_paused on a 423 commit, with no quote and no reveal', async () => {
    const h = harness({ commit: async () => Promise.reject(new GhostError(423, 'GHOST_PAUSED')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    await h.tickAt('10:10:00')
    await h.tickAt('10:30:00')
    expect(h.results()).toEqual([{ v: 1, type: 'result', id: ID, status: 'void', reason: 'ghost_paused' }])
    expect(h.store.get(`refund-needed:${ID}`)).toBe('void_round')
    expect(h.store.get(`scored:${ID}`)).toBe(true)
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(0)
    expect(h.revealCalls()).toHaveLength(0)
    expect(h.commitCalls()).toHaveLength(1)
  })

  it('retries a commit that fails with a non-423 error on the next tick', async () => {
    let fail = true
    const h = harness({
      commit: async () => {
        if (fail) throw new GhostError(503, 'UPSTREAM_UNAVAILABLE')
        return {}
      },
    })
    await h.tickAt('10:04:00')
    fail = false
    await h.tickAt('10:04:01')
    expect(h.commitCalls()).toHaveLength(2)
    expect(h.results()).toHaveLength(0)
  })
})

describe('scheduler lock', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  it('acquires the lock with pg_try_advisory_lock and releases the connection when it is taken', async () => {
    const release = vi.fn()
    const client = {
      query: vi.fn<(sql: string) => Promise<{ rows: { ok: boolean }[] }>>(async () => ({ rows: [{ ok: false }] })),
      release,
    }
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool
    expect(await tryLock(pool)).toBeNull()
    expect(client.query.mock.calls[0]?.[0]).toContain("pg_try_advisory_lock(hashtext('ghost-race-scheduler'))")
    expect(release).toHaveBeenCalledWith()
  })

  it('keeps the lease when the lock is granted', async () => {
    const client = { query: vi.fn(async () => ({ rows: [{ ok: true }] })), release: vi.fn() }
    const pool = { connect: vi.fn(async () => client) } as unknown as Pool
    expect(await tryLock(pool)).toBe(client)
  })

  it('runs no tick without the lock, and retries the lock every 10 s', async () => {
    const lock = vi.fn(async () => null)
    const tick = vi.fn(async () => {})
    const stop = runScheduler({ log: createLogger(() => {}), lock, tick })
    await vi.advanceTimersByTimeAsync(25_000)
    expect(lock).toHaveBeenCalledTimes(3)
    expect(tick).not.toHaveBeenCalled()
    await stop()
  })

  it('ticks once a second while it holds the lock and releases it on stop', async () => {
    const release = vi.fn()
    const lease = { on: vi.fn(), release } as unknown as PoolClient
    const tick = vi.fn(async () => {})
    const stop = runScheduler({ log: createLogger(() => {}), lock: async () => lease, tick })
    await vi.advanceTimersByTimeAsync(3_000)
    expect(tick.mock.calls.length).toBeGreaterThanOrEqual(3)
    await stop()
    expect(release).toHaveBeenCalledWith(true)
  })
})
