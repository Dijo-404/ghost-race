import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Pool, PoolClient } from 'pg'
import type { Message, RaceId } from '@ghost/protocol/types'
import type { PicksRow, RoundsRow } from '@ghost/store'
import { GhostError } from './ghostclient.js'
import type { HcsPublisher } from './hcs.js'
import { scorePoll, type ResultStore } from './jobs/results.js'
import { createLogger } from './log.js'
import {
  createRounds,
  QUOTE_TOLERANCE_MS,
  roundIdAt,
  runScheduler,
  scheduleFor,
  tryLock,
  type RoundDeps,
} from './rounds.js'

const ID = 'r-2026-12-05T10:05Z' as RaceId
const NEXT = 'r-2026-12-05T10:10Z' as RaceId
const at = (hms: string) => new Date(`2026-12-05T${hms}Z`)
const OPEN = at('10:05:00')
const CLOSE = at('10:10:00')
// A commit consensus 0.5 s before openAt, the only kind a healthy commit can return.
const EARLY = { consensusTimestamp: '1796465099.500000000' }

type Input = { id: string }

function harness(
  opts: {
    commit?: (input: Input) => Promise<unknown>
    quote?: () => Promise<unknown>
    publish?: HcsPublisher['publish']
    reveal?: () => Promise<unknown>
  } = {},
) {
  let now = at('10:03:00')
  const store = new Map<string, unknown>()
  let failPrefix: string | null = null
  let failIf: ((key: string, value: unknown) => boolean) | null = null
  const messages: Message[] = []
  let quotes = 0
  const commit = vi.fn<(input: Input) => Promise<unknown>>(opts.commit ?? (async () => EARLY))
  const reveal = vi.fn<(input: Input) => Promise<unknown>>(opts.reveal ?? (async () => ({})))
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
        if ((failPrefix && key.startsWith(failPrefix)) || failIf?.(key, value)) {
          failPrefix = null
          failIf = null
          throw new Error('kv unavailable')
        }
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
  // Tick at a wall-clock time; other rounds in the tick window share the loop. Round advances run detached, so wait for them.
  const tickAt = async (hms: string) => {
    now = at(hms)
    await rounds.tick()
    await rounds.idle()
  }
  // For a test where one round's step never settles, so idle() would never return. The macrotask flush lets ready steps finish.
  const tickNoWait = async (hms: string) => {
    now = at(hms)
    await rounds.tick()
    await new Promise<void>((resolve) => setTimeout(resolve, 0))
  }
  const own = (m: Message) => 'id' in m && m.id === ID
  return {
    store,
    commit,
    reveal,
    quote,
    hcs,
    tickAt,
    tickNoWait,
    failNextWriteTo: (prefix: string) => {
      failPrefix = prefix
    },
    failNextWriteIf: (pred: (key: string, value: unknown) => boolean) => {
      failIf = pred
    },
    all: () => messages,
    messages: () => messages.filter(own),
    results: () => messages.filter(own).filter((m) => m.type === 'result'),
    quotesFor: (id: RaceId) => messages.filter((m) => m.type === 'quote' && m.id === id),
    commitCalls: (id: RaceId = ID) => commit.mock.calls.filter(([input]) => input.id === id),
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
    expect(quotes[0]).toMatchObject({ v: 1, id: ID, tokenIn: 'WETH', tokenOut: 'USDC', requestedAt: '2026-12-05T10:05:00Z' })
    expect(quotes[1]).toMatchObject({ phase: 'close', requestedAt: '2026-12-05T10:10:00Z' })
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
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    await h.tickAt('10:06:00')
    await h.tickAt('10:07:00')
    expect(h.hcs.publish.mock.calls.filter(([, m]) => m.type === 'quote' && m.id === ID)).toHaveLength(1)
  })

  it('takes the open quote late in the tolerance window', async () => {
    const h = harness()
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:10')
    expect(h.quotesFor(ID)).toMatchObject([{ phase: 'open', requestedAt: '2026-12-05T10:05:10Z' }])
  })
})

describe('deadlines and restarts', () => {
  it('asks the ghost once after openAt, and voids through refund-needed on TOO_LATE with no publish', async () => {
    const h = harness({ commit: async () => Promise.reject(new GhostError(409, 'TOO_LATE')) })
    await h.tickAt('10:05:00')
    await h.tickAt('10:06:00')
    expect(h.commitCalls()).toHaveLength(1)
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })
    expect(h.quotesFor(ID)).toHaveLength(0)
    expect(h.messages()).toHaveLength(0)
    expect(h.store.has(`scored:${ID}`)).toBe(false)
  })

  it('voids a commit that TOO_LATE rejects, without a quote or a publish', async () => {
    const h = harness({ commit: async () => Promise.reject(new GhostError(409, 'TOO_LATE')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:04:30')
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })
    expect(h.quotesFor(ID)).toHaveLength(0)
    expect(h.commitCalls()).toHaveLength(1)
    expect(h.messages()).toHaveLength(0)
  })

  it('keeps retrying a 503 commit until openAt, then makes one last attempt and voids on failure', async () => {
    const h = harness({ commit: async () => Promise.reject(new GhostError(503, 'UPSTREAM_UNAVAILABLE')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:04:30')
    expect(h.commitCalls()).toHaveLength(2)
    expect(h.store.has(`refund-needed:${ID}`)).toBe(false)
    await h.tickAt('10:05:00')
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })
    expect(h.commitCalls()).toHaveLength(3)
    await h.tickAt('10:05:30')
    expect(h.commitCalls()).toHaveLength(3)
    expect(h.messages()).toHaveLength(0)
  })

  it('a cold start at 10:04 flags the 09:55 and 10:00 rounds for refund without publishing, and asks the ghost once for each', async () => {
    const h = harness({ commit: async (input) => (input.id === ID ? EARLY : Promise.reject(new GhostError(409, 'TOO_LATE'))) })
    await h.tickAt('10:04:00')
    expect(h.store.get('refund-needed:r-2026-12-05T10:00Z')).toEqual({ reason: 'ghost_paused' })
    expect(h.store.get('refund-needed:r-2026-12-05T09:55Z')).toEqual({ reason: 'ghost_paused' })
    expect(h.commitCalls('r-2026-12-05T10:00Z' as RaceId)).toHaveLength(1)
    expect(h.quotesFor('r-2026-12-05T10:00Z' as RaceId)).toHaveLength(0)
    expect(h.commitCalls()).toHaveLength(1)
    expect(h.messages()).toHaveLength(0)
  })

  it('a cold start at 10:12 flags the 10:05 round for refund, takes no quote or reveal, and publishes nothing', async () => {
    const h = harness({ commit: async () => Promise.reject(new GhostError(409, 'TOO_LATE')) })
    await h.tickAt('10:12:00')
    expect(h.commitCalls()).toHaveLength(1)
    expect(h.quote).not.toHaveBeenCalled()
    expect(h.revealCalls()).toHaveLength(0)
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })
    await h.tickAt('10:12:30')
    expect(h.messages()).toHaveLength(0)
  })

  it('a commit that landed while its record write failed is not voided after openAt', async () => {
    const h = harness()
    h.failNextWriteIf((key, value) => key === `round:${ID}` && (value as { commit?: boolean }).commit === true)
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    expect(h.commitCalls()).toHaveLength(2)
    expect(h.store.get(`round:${ID}`)).toMatchObject({ commit: true })
    expect(h.store.has(`refund-needed:${ID}`)).toBe(false)
    expect(h.store.has(`scored:${ID}`)).toBe(false)
    expect(h.quotesFor(ID)).toMatchObject([{ phase: 'open' }])
  })

  it('a restart at 10:11 with commit recorded takes no open or close quote, and reveals once', async () => {
    const h = harness()
    h.store.set(`round:${ID}`, { commit: true })
    await h.tickAt('10:11:00')
    await vi.waitFor(() => expect(h.store.get(`round:${ID}`)).toMatchObject({ reveal: true }))
    expect(h.quote).not.toHaveBeenCalled()
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'quote_unavailable' })
    expect(h.revealCalls()).toHaveLength(1)
    expect(h.messages()).toHaveLength(0)
  })

  it('a restart at 10:10:20 misses the close quote window and does not quote at closeAt', async () => {
    const h = harness()
    h.store.set(`round:${ID}`, { commit: true, open: { quoteId: 'q0', amountOut: '1', requestedAt: '2026-12-05T10:05:00Z' } })
    await h.tickAt('10:10:20')
    expect(h.quote).not.toHaveBeenCalled()
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'quote_unavailable' })
  })

  it('does not re-quote or re-void a round whose refund flag is set but whose round state write failed', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('NO_ROUTE')) })
    await h.tickAt('10:04:00')
    h.failNextWriteTo('round:')
    await expect(h.tickAt('10:05:00')).resolves.toBeUndefined()
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'quote_unavailable' })
    await h.tickAt('10:05:01')
    await h.tickAt('10:10:00')
    // One failing open quote for ID, plus the next round's open quote at 10:10.
    expect(h.quote).toHaveBeenCalledTimes(2)
    expect(h.messages()).toHaveLength(0)
    expect(h.revealCalls()).toHaveLength(1)
  })
})

describe('commit consensus against openAt', () => {
  const late = (consensusTimestamp: string) => harness({ commit: async () => ({ consensusTimestamp }) })

  it.each([
    ['exactly at openAt', '1796465100.000000000'],
    ['1 s after openAt', '1796465101.000000000'],
    ['a malformed stamp', 'soon'],
  ])('voids a commit stamped %s with no quote and no publish', async (_label, consensus) => {
    const h = late(consensus)
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    expect(h.commitCalls()).toHaveLength(1)
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })
    expect(h.store.get(`round:${ID}`)).toMatchObject({ voided: 'ghost_paused' })
    expect(h.store.get(`round:${ID}`)).not.toHaveProperty('commit')
    expect(h.quotesFor(ID)).toHaveLength(0)
    expect(h.messages()).toHaveLength(0)
  })

  it('proceeds when the commit is stamped 1 ms before openAt', async () => {
    const h = late('1796465099.999000000')
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    expect(h.store.has(`refund-needed:${ID}`)).toBe(false)
    expect(h.store.get(`round:${ID}`)).toMatchObject({ commit: true, open: { quoteId: 'q1' } })
    expect(h.quotesFor(ID)).toMatchObject([{ phase: 'open' }])
  })
})

describe('failure paths', () => {
  it('flags the refund on a quote failure at open, takes no close quote, and still reveals at closeAt', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('NO_ROUTE')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'quote_unavailable' })
    expect(h.store.has(`scored:${ID}`)).toBe(false)
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(0)
    expect(h.results()).toHaveLength(0)

    await h.tickAt('10:10:00')
    expect(h.messages().filter((m) => m.type === 'quote')).toHaveLength(0)
    expect(h.revealCalls()).toHaveLength(1)
  })

  it('takes no quote and publishes no result over repeated polls past closeAt plus the reveal grace', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('TIMEOUT')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    for (const hms of ['10:06:00', '10:07:00', '10:08:00', '10:10:00', '10:21:00']) await h.tickAt(hms)
    // One failing open quote for ID, plus the next round's open quote at 10:10.
    expect(h.quote).toHaveBeenCalledTimes(2)
    expect(h.messages()).toHaveLength(0)
  })

  it('voids through refund-needed on a 423 commit, publishing nothing, with no quote and no reveal', async () => {
    const h = harness({ commit: async () => Promise.reject(new GhostError(423, 'GHOST_PAUSED')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    await h.tickAt('10:10:00')
    await h.tickAt('10:30:00')
    expect(h.store.get(`refund-needed:${ID}`)).toEqual({ reason: 'ghost_paused' })
    expect(h.store.has(`scored:${ID}`)).toBe(false)
    expect(h.messages()).toHaveLength(0)
    expect(h.quotesFor(ID)).toHaveLength(0)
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

  it('a slow commit for the next round does not delay the current round close quote', async () => {
    const h = harness({ commit: (input) => (input.id === NEXT ? new Promise(() => {}) : Promise.resolve(EARLY)) })
    await h.tickNoWait('10:04:00')
    await h.tickNoWait('10:05:00')
    await h.tickNoWait('10:09:00')
    await h.tickNoWait('10:10:00')
    await vi.waitFor(() => expect(h.quotesFor(ID)).toHaveLength(2))
    expect(h.commitCalls(NEXT)).toHaveLength(1)
    expect(h.quotesFor(ID)).toMatchObject([
      { phase: 'open' },
      { phase: 'close', requestedAt: '2026-12-05T10:10:00Z' },
    ])
    expect(h.results()).toHaveLength(0)
  })

  it('a slow reveal does not delay the next round open quote, and is not called twice', async () => {
    const h = harness({ reveal: () => new Promise(() => {}) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    await h.tickAt('10:09:00')
    await h.tickAt('10:10:00')
    expect(h.revealCalls()).toHaveLength(1)
    expect(h.quotesFor(NEXT)).toMatchObject([{ phase: 'open', requestedAt: '2026-12-05T10:10:00Z' }])
    expect(h.quotesFor(ID)).toMatchObject([{ phase: 'open' }, { phase: 'close' }])
    await h.tickAt('10:10:01')
    expect(h.revealCalls()).toHaveLength(1)
  })

  it('a commit hung on one round leaves the next round open quote to land inside the tolerance', async () => {
    const h = harness({ commit: (input) => (input.id === ID ? new Promise(() => {}) : Promise.resolve(EARLY)) })
    await h.tickNoWait('10:04:00')
    await h.tickNoWait('10:05:00')
    await h.tickNoWait('10:09:00')
    await h.tickNoWait('10:10:14')
    await vi.waitFor(() => expect(h.quotesFor(NEXT)).toHaveLength(1))
    expect(h.quotesFor(NEXT)).toMatchObject([{ phase: 'open', requestedAt: '2026-12-05T10:10:14Z' }])
    expect(at('10:10:14').getTime() - at('10:10:00').getTime()).toBeLessThanOrEqual(QUOTE_TOLERANCE_MS)
    expect(h.quotesFor(ID)).toHaveLength(0)
    expect(h.commitCalls(NEXT)).toHaveLength(1)
    expect(h.results()).toHaveLength(0)
  })

  it('a kv read that throws for one round does not reject the tick or stall the next round', async () => {
    const now = at('10:10:00')
    const store = new Map<string, unknown>()
    const commit = vi.fn(async () => EARLY)
    const quote = vi.fn(async () => ({
      quoteId: 'q1',
      chainId: 1,
      amountIn: '1000000000000000000',
      amountOut: '3412550000',
      requestedAt: '2026-12-05T10:10:00Z',
      raw: {},
    }))
    const rounds = createRounds({
      kv: {
        get: async <T>(key: string) => {
          if (key === `round:${ID}`) throw new Error('kv down')
          return (store.has(key) ? store.get(key) : null) as T | null
        },
        set: async (key, value) => {
          store.set(key, value)
        },
      },
      ghost: { commit, reveal: vi.fn(async () => ({})) } as unknown as RoundDeps['ghost'],
      uniswap: { quote } as unknown as RoundDeps['uniswap'],
      hcs: { publish: vi.fn(async () => ({ sequence: 1, consensusTimestamp: null })) } as unknown as HcsPublisher,
      clock: () => now,
      log: createLogger(() => {}),
      chainId: 1,
    })
    await expect(rounds.tick()).resolves.toBeUndefined()
    await rounds.idle()
    expect(commit).toHaveBeenCalledWith(expect.objectContaining({ id: NEXT }))
    expect(quote).toHaveBeenCalledTimes(1)
  })
})

describe('reveal retries and quote replays', () => {
  it('keeps retrying a reveal that fails past closeAt plus 5 min, and reveals once it succeeds', async () => {
    let ok = false
    const h = harness({ reveal: async () => (ok ? {} : Promise.reject(new Error('swap down'))) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')
    await h.tickAt('10:10:00')
    await h.tickAt('10:15:00')
    expect(h.revealCalls()).toHaveLength(2)
    ok = true
    await h.tickAt('10:16:00')
    await vi.waitFor(() => expect(h.store.get(`round:${ID}`)).toMatchObject({ reveal: true }))
    await h.tickAt('10:16:30')
    expect(h.revealCalls()).toHaveLength(3)
  })

  it('a restart at closeAt plus 6 min with commit, open and close recorded reveals', async () => {
    const h = harness()
    h.store.set(`round:${ID}`, {
      commit: true,
      open: { quoteId: 'q1', amountOut: '1', requestedAt: '2026-12-05T10:05:00Z' },
      close: { quoteId: 'q2', amountOut: '2', requestedAt: '2026-12-05T10:10:00Z' },
    })
    await h.tickAt('10:16:00')
    await vi.waitFor(() => expect(h.store.get(`round:${ID}`)).toMatchObject({ reveal: true }))
    expect(h.revealCalls()).toHaveLength(1)
    expect(h.quote).not.toHaveBeenCalled()
  })

  it('a failed round write after the open quote publish re-sends the same quote and takes no new price', async () => {
    const h = harness()
    await h.tickAt('10:04:00')
    h.failNextWriteIf((key, value) => key === `round:${ID}` && 'open' in (value as object))
    await h.tickAt('10:05:00')
    await h.tickAt('10:05:01')
    expect(h.quote).toHaveBeenCalledTimes(1)
    const opens = h.quotesFor(ID)
    expect(opens).toHaveLength(2)
    expect(opens[1]).toEqual(opens[0])
    expect(h.store.get(`round:${ID}`)).toMatchObject({ open: { quoteId: 'q1', amountOut: '3412550000' } })
    await h.tickAt('10:10:00')
    expect(h.quotesFor(ID).filter((m) => m.type === 'quote' && m.phase === 'close')).toHaveLength(1)
    // ID open, ID close, and the next round's open at 10:10.
    expect(h.quote).toHaveBeenCalledTimes(3)
  })
})

describe('hand-off to the results job', () => {
  it('a scheduler void reaches the results job, which publishes one result and refunds the pick', async () => {
    const h = harness({ quote: async () => Promise.reject(new Error('NO_ROUTE')) })
    await h.tickAt('10:04:00')
    await h.tickAt('10:05:00')

    const round = { id: ID, closes_at: CLOSE, reveal_seq: null } as unknown as RoundsRow
    const pickRows = [
      { id: 1, round_id: ID, player_account: '0.0.5', choice: 'UP', payment_tx: '0.0.5@1.1', outcome: null, refund_tx: null },
    ] as unknown as PicksRow[]
    const published: Message[] = []
    const refund = vi.fn<(input: { roundId: string; reason: string }) => Promise<{ tx: string }>>(async () => ({ tx: '0.0.9@1.2' }))
    const store = {
      closedUnscored: async (now: Date) =>
        now < CLOSE || h.store.has(`scored:${ID}`) ? [] : [round],
      unrowedRefunds: async () => [],
      unposted: async () => [],
      picks: async () => pickRows,
      refundOwed: async () => pickRows.filter((p) => p.refund_tx === null && p.outcome === 'void'),
      setOutcome: async (id: PicksRow['id'], outcome: string, refundTx: string | null) => {
        const row = pickRows.find((p) => p.id === id)!
        Object.assign(row, { outcome, refund_tx: refundTx })
      },
      getKv: async (k: string) => (h.store.get(k) ?? null) as never,
      setKv: async (k: string, v: unknown) => {
        h.store.set(k, v)
      },
    } as unknown as ResultStore
    const deps = {
      store,
      hcs: {
        publish: async (_topic: 'rounds', message: Message) => {
          published.push(message)
          return { sequence: published.length, consensusTimestamp: '1.0' }
        },
      },
      ghost: { refund },
      entryFeeTinybar: '100000000',
      revealAt: async () => null,
      clock: () => at('10:10:00'),
      log: createLogger(() => {}),
    }

    await scorePoll(deps)
    await scorePoll(deps)

    expect(published.filter((m) => m.type === 'result')).toMatchObject([
      { type: 'result', id: ID, status: 'void', reason: 'quote_unavailable' },
    ])
    expect(published.filter((m) => m.type === 'settle')).toMatchObject([
      { type: 'settle', id: ID, player: '0.0.5', outcome: 'void', refundTx: '0.0.9@1.2' },
    ])
    expect(refund).toHaveBeenCalledTimes(1)
    expect(refund.mock.calls[0]?.[0]).toMatchObject({ roundId: ID, reason: 'void_round' })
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
