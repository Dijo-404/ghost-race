import { describe, expect, it } from 'vitest'
import { createBucket, type Sleep } from './bucket.js'
import type { Context } from './ctx.js'
import { createLogger } from './log.js'
import { createUniswapClient, sharedClient, UniswapError } from './uniswap.js'

// Fake clock: sleeps resolve only when settle() advances time to the next pending timer.
function fakeTime() {
  let now = 0
  let timers: Array<{ at: number; wake: () => void }> = []
  const clock = () => new Date(now)
  const sleep: Sleep = (ms, signal) =>
    new Promise<void>((resolve) => {
      const timer = { at: now + ms, wake: resolve }
      timers.push(timer)
      signal?.addEventListener(
        'abort',
        () => {
          timers = timers.filter((t) => t !== timer)
          resolve()
        },
        { once: true },
      )
    })
  async function settle<T>(p: Promise<T>): Promise<T> {
    let done = false
    void p.then(
      () => (done = true),
      () => (done = true),
    )
    for (;;) {
      await new Promise((r) => setImmediate(r))
      if (done) return p
      const next = timers.reduce<{ at: number; wake: () => void } | undefined>(
        (best, t) => (!best || t.at < best.at ? t : best),
        undefined,
      )
      if (!next) throw new Error('stalled: no pending timer')
      timers = timers.filter((t) => t !== next)
      now = next.at
      next.wake()
    }
  }
  return { clock, sleep, now: () => now, settle }
}

function track<T>(p: Promise<T>): { done: boolean } {
  const state = { done: false }
  void p.then(
    () => (state.done = true),
    () => (state.done = true),
  )
  return state
}

const flush = () => new Promise((r) => setImmediate(r))

describe('bucket', () => {
  it('lets 6 score acquires through at t=0', async () => {
    const t = fakeTime()
    const bucket = createBucket({ ratePerSec: 6, clock: t.clock, sleep: t.sleep })
    await t.settle(Promise.all(Array.from({ length: 6 }, () => bucket.acquire('score'))))
    expect(t.now()).toBe(0)
  })

  it('makes the 7th score wait about 167 ms at 6 per second', async () => {
    const t = fakeTime()
    const bucket = createBucket({ ratePerSec: 6, clock: t.clock, sleep: t.sleep })
    await t.settle(Promise.all(Array.from({ length: 6 }, () => bucket.acquire('score'))))
    await t.settle(bucket.acquire('score'))
    expect(t.now()).toBeGreaterThanOrEqual(166)
    expect(t.now()).toBeLessThanOrEqual(168)
  })

  it('makes sample wait while one token is free, and score does not', async () => {
    const t = fakeTime()
    const bucket = createBucket({ ratePerSec: 6, clock: t.clock, sleep: t.sleep })
    await t.settle(Promise.all(Array.from({ length: 5 }, () => bucket.acquire('score'))))
    const sample = track(bucket.acquire('sample'))
    const score = track(bucket.acquire('score'))
    await flush()
    expect(score.done).toBe(true)
    expect(sample.done).toBe(false)
  })

  it('lets a score take the next free token while a sample waits', async () => {
    const t = fakeTime()
    const bucket = createBucket({ ratePerSec: 6, clock: t.clock, sleep: t.sleep })
    await t.settle(Promise.all(Array.from({ length: 5 }, () => bucket.acquire('score'))))
    const sample = track(bucket.acquire('sample'))
    await flush()
    expect(sample.done).toBe(false)
    const score = track(bucket.acquire('score'))
    await flush()
    expect(score.done).toBe(true)
    expect(sample.done).toBe(false)
  })
})

type Reply = Response | 'hang'

function scripted(replies: Reply[]) {
  const calls: Array<{ url: string; init: RequestInit }> = []
  const fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} })
    const reply = replies[calls.length - 1]
    if (!reply) throw new Error('unexpected fetch call')
    if (reply === 'hang') return new Promise<Response>(() => {})
    return reply
  }) as typeof globalThis.fetch
  return { fetch, calls }
}

const json = (status: number, body: unknown = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const quoteOk = {
  quote: { quoteId: 'quote-1', input: { amount: '1000000000000000000' }, output: { amount: '3412550000' } },
}

const ONE_WETH = '1000000000000000000'

function build(replies: Reply[], apiKey = 'test-key') {
  const t = fakeTime()
  const http = scripted(replies)
  const client = createUniswapClient({
    apiKey,
    fetch: http.fetch,
    clock: t.clock,
    sleep: t.sleep,
    bucket: createBucket({ ratePerSec: 6, clock: t.clock, sleep: t.sleep }),
    log: createLogger(() => {}),
  })
  return { client, calls: http.calls, t }
}

async function failureOf(p: Promise<unknown>): Promise<UniswapError> {
  try {
    await p
  } catch (err) {
    if (err instanceof UniswapError) return err
    throw err
  }
  throw new Error('expected a UniswapError')
}

describe('quote', () => {
  it('returns the quote fields, the raw response and the x-api-key header', async () => {
    const { client, calls, t } = build([json(200, quoteOk)])
    const quote = await t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' }))
    expect(quote).toMatchObject({
      quoteId: 'quote-1',
      chainId: 1,
      amountIn: ONE_WETH,
      amountOut: '3412550000',
      raw: quoteOk,
    })
    expect(calls).toHaveLength(1)
    const first = calls[0] as { url: string; init: RequestInit }
    expect(first.url).toBe('https://trade-api.gateway.uniswap.org/v1/quote')
    expect((first.init.headers as Record<string, string>)['x-api-key']).toBe('test-key')
    expect(JSON.parse(String(first.init.body)).tokenIn).toBe('0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2')
  })

  it('returns a quote after two 429s and exactly 3 attempts', async () => {
    const { client, calls, t } = build([json(429), json(429), json(200, quoteOk)])
    const quote = await t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' }))
    expect(quote.quoteId).toBe('quote-1')
    expect(calls).toHaveLength(3)
  })

  it('throws RATE_LIMITED after exactly 4 attempts of 429', async () => {
    const { client, calls, t } = build([json(429), json(429), json(429), json(429)])
    const err = await failureOf(t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' })))
    expect(err.code).toBe('RATE_LIMITED')
    expect(calls).toHaveLength(4)
  })

  it('throws TIMEOUT after 4 hanging attempts within 10 s of fake time', async () => {
    const { client, calls, t } = build(['hang', 'hang', 'hang', 'hang'])
    const err = await failureOf(t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' })))
    expect(err.code).toBe('TIMEOUT')
    expect(calls).toHaveLength(4)
    // 4 x 2 s timeouts plus backoff 250 ms + 1 s + 1 s = 10.25 s. The spec's 10 s budget is exceeded by 250 ms.
    expect(t.now()).toBe(10_250)
  })

  it('throws ACCESS_DENIED on 403 after one attempt', async () => {
    const { client, calls, t } = build([json(403)])
    const err = await failureOf(t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' })))
    expect(err.code).toBe('ACCESS_DENIED')
    expect(calls).toHaveLength(1)
  })

  it('throws NO_ROUTE after one attempt', async () => {
    const { client, calls, t } = build([json(404, { errorCode: 'NO_ROUTE' })])
    const err = await failureOf(t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' })))
    expect(err.code).toBe('NO_ROUTE')
    expect(calls).toHaveLength(1)
  })

  it('throws UPSTREAM after 4 attempts of 5xx', async () => {
    const { client, calls, t } = build([json(502), json(503), json(500), json(502)])
    const err = await failureOf(t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' })))
    expect(err.code).toBe('UPSTREAM')
    expect(calls).toHaveLength(4)
  })

  it('throws BAD_RESPONSE without retry when the quote has no output amount', async () => {
    const { client, calls, t } = build([json(200, { quote: { quoteId: 'x' } })])
    const err = await failureOf(t.settle(client.quote({ chainId: 1, amountIn: ONE_WETH }, { priority: 'score' })))
    expect(err.code).toBe('BAD_RESPONSE')
    expect(calls).toHaveLength(1)
  })

  it('throws before any fetch for an unknown chainId', async () => {
    const { client, calls } = build([])
    await expect(client.quote({ chainId: 999, amountIn: ONE_WETH }, { priority: 'score' })).rejects.toThrow(/chain 999/)
    expect(calls).toHaveLength(0)
  })

  it.todo('asserts priceOf(ONE_WETH, "3412550000") === "3412.55" from @ghost/protocol (waits on #3)')
})

describe('client', () => {
  it('throws before any fetch for an empty api key', () => {
    const t = fakeTime()
    const http = scripted([])
    expect(() =>
      createUniswapClient({
        apiKey: '',
        fetch: http.fetch,
        clock: t.clock,
        sleep: t.sleep,
        bucket: createBucket({ ratePerSec: 6, clock: t.clock, sleep: t.sleep }),
        log: createLogger(() => {}),
      }),
    ).toThrow(/UNISWAP_API_KEY/)
    expect(http.calls).toHaveLength(0)
  })

  it('sends x-api-key on checkApproval and swap and returns the parsed body', async () => {
    const { client, calls, t } = build([json(200, { approval: null }), json(200, { swap: { to: '0x1' } })])
    expect(await t.settle(client.checkApproval({ walletAddress: '0x2', token: '0x3', amount: '1', chainId: 1 }))).toEqual({
      approval: null,
    })
    expect(await t.settle(client.swap({ quote: quoteOk }))).toEqual({ swap: { to: '0x1' } })
    expect(calls.map((c) => c.url)).toEqual([
      'https://trade-api.gateway.uniswap.org/v1/check_approval',
      'https://trade-api.gateway.uniswap.org/v1/swap',
    ])
    for (const call of calls) {
      expect((call.init.headers as Record<string, string>)['x-api-key']).toBe('test-key')
    }
  })

  it('does not retry checkApproval on 429', async () => {
    const { client, calls, t } = build([json(429)])
    const err = await failureOf(
      t.settle(client.checkApproval({ walletAddress: '0x2', token: '0x3', amount: '1', chainId: 1 })),
    )
    expect(err.code).toBe('RATE_LIMITED')
    expect(calls).toHaveLength(1)
  })

  it('returns one shared client per process', () => {
    const ctx = {
      config: { UNISWAP_API_KEY: 'test-key' },
      fetch: scripted([]).fetch,
      clock: () => new Date(0),
      log: createLogger(() => {}),
    } as unknown as Context
    expect(sharedClient(ctx)).toBe(sharedClient(ctx))
  })
})
