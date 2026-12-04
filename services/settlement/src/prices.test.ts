import request from 'supertest'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PAIR } from '@ghost/protocol/constants'
import { loadConfig } from './config.js'
import { createContext } from './ctx.js'
import { createPricesRouter } from './internal/prices.js'
import { createLogger } from './log.js'
import sampler from './jobs/sampler.js'
import { createRing, ring, type Sample } from './prices.js'
import { createServer } from './server.js'
import { UniswapError } from './uniswap.js'

const hoisted = vi.hoisted(() => ({ quote: vi.fn() }))

vi.mock('./uniswap.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./uniswap.js')>()),
  sharedClient: () => ({ quote: hoisted.quote }),
}))

const START = Date.parse('2026-12-05T10:00:00Z')
const TOKEN = 'test-token'

const iso = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z')

function sample(i: number): Sample {
  return { ts: iso(START + i * 15_000), price: '3412.55', quoteId: `q${i}` }
}

function quoteAt(id: string) {
  return {
    quoteId: id,
    chainId: 1,
    amountIn: PAIR.amountIn,
    amountOut: '3412550000',
    requestedAt: new Date().toISOString(),
    raw: {},
  }
}

describe('createRing', () => {
  it('returns samples oldest first and only those newer than the cutoff', () => {
    const r = createRing(10)
    for (let i = 0; i < 3; i++) r.push(sample(i))
    expect(r.since(START + 15_000).map((s) => s.quoteId)).toEqual(['q2'])
    expect(r.since(-Infinity).map((s) => s.quoteId)).toEqual(['q0', 'q1', 'q2'])
  })

  it('drops the oldest sample when pushing past capacity', () => {
    const r = createRing(960)
    for (let i = 0; i < 961; i++) r.push(sample(i))
    const all = r.since(-Infinity)
    expect(all).toHaveLength(960)
    expect(all[0]?.quoteId).toBe('q1')
    expect(all[959]?.quoteId).toBe('q960')
  })
})

describe('sampler', () => {
  let stops: Array<() => Promise<void>> = []
  let logs: string[] = []
  let t0 = START
  let runs = 0

  beforeEach(() => {
    // Each test gets its own hour so the shared ring never mixes samples across tests.
    t0 = START + ++runs * 3_600_000
    logs = []
    vi.useFakeTimers()
    vi.setSystemTime(t0)
    let n = 0
    hoisted.quote.mockReset()
    hoisted.quote.mockImplementation(async () => quoteAt(`q${++n}`))
  })

  afterEach(async () => {
    for (const stop of stops) await stop()
    stops = []
    vi.useRealTimers()
  })

  function startSampler() {
    const config = loadConfig({})
    const ctx = createContext(config, {
      log: createLogger((line) => logs.push(line)),
      clock: () => new Date(),
    })
    return sampler.start(ctx).then((stop) => {
      if (stop) stops.push(stop)
      return stop
    })
  }

  it('samples at start and every 15 seconds over 60 seconds of fake time', async () => {
    await startSampler()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(hoisted.quote).toHaveBeenCalledTimes(5)
    const mine = ring.since(t0 - 1).map((s) => s.ts)
    expect(mine).toEqual([iso(t0), iso(t0 + 15_000), iso(t0 + 30_000), iso(t0 + 45_000), iso(t0 + 60_000)])
  })

  it('sends every quote with priority sample on the configured chain', async () => {
    await startSampler()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(hoisted.quote).toHaveBeenCalledTimes(2)
    for (const call of hoisted.quote.mock.calls) {
      expect(call[0]).toEqual({ chainId: 1, amountIn: PAIR.amountIn })
      expect(call[1]).toEqual({ priority: 'sample' })
    }
  })

  it('waits 30 seconds after RATE_LIMITED and returns to 15 seconds after a success', async () => {
    const at: number[] = []
    hoisted.quote.mockReset()
    hoisted.quote.mockImplementation(async () => {
      at.push(Date.now() - t0)
      if (at.length === 1) throw new UniswapError('RATE_LIMITED', 'HTTP 429')
      return quoteAt(`q${at.length}`)
    })
    await startSampler()
    await vi.advanceTimersByTimeAsync(60_000)
    expect(at).toEqual([0, 30_000, 45_000, 60_000])
  })

  it('logs other errors, keeps 15 seconds, and pushes nothing for the failed attempt', async () => {
    const at: number[] = []
    hoisted.quote.mockReset()
    hoisted.quote.mockImplementation(async () => {
      at.push(Date.now() - t0)
      if (at.length === 1) throw new UniswapError('UPSTREAM', 'HTTP 503')
      return quoteAt(`q${at.length}`)
    })
    await startSampler()
    await vi.advanceTimersByTimeAsync(15_000)
    expect(at).toEqual([0, 15_000])
    expect(logs.some((line) => line.includes('"code":"UPSTREAM"'))).toBe(true)
    expect(ring.since(t0 - 1).map((s) => s.quoteId)).toEqual(['q2'])
  })

  it('stops sampling once the stop function runs', async () => {
    const stop = await startSampler()
    await stop?.()
    stops = []
    await vi.advanceTimersByTimeAsync(60_000)
    expect(hoisted.quote).toHaveBeenCalledTimes(1)
  })
})

describe('GET /internal/prices', () => {
  function app(source = createRing(960), clock = () => new Date(START + 14_385_000)) {
    const ctx = createContext(loadConfig({ INTERNAL_TOKEN: TOKEN }), { log: createLogger(() => {}) })
    return createServer(ctx, [createPricesRouter(source, clock)])
  }

  it('rejects a missing token with 401', async () => {
    const res = await request(app()).get('/internal/prices')
    expect(res.status).toBe(401)
    expect(res.body.error.code).toBe('UNAUTHORIZED')
  })

  it.each(['0', 'abc', '241', '1.5', '', '-1', '1e2'])('rejects minutes=%s with 400', async (minutes) => {
    const res = await request(app())
      .get('/internal/prices')
      .query({ minutes })
      .set('x-internal-token', TOKEN)
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('BAD_REQUEST')
  })

  it('returns exactly the three samples in the contract shape, oldest first', async () => {
    const source = createRing(960)
    for (let i = 0; i < 3; i++) source.push(sample(i))
    const res = await request(app(source, () => new Date(START + 30_000)))
      .get('/internal/prices')
      .query({ minutes: 60 })
      .set('x-internal-token', TOKEN)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ pair: 'WETH/USDC', samples: [sample(0), sample(1), sample(2)] })
  })

  it('returns all 960 samples of a full ring for minutes=240', async () => {
    const source = createRing(960)
    for (let i = 0; i < 960; i++) source.push(sample(i))
    const res = await request(app(source))
      .get('/internal/prices')
      .query({ minutes: 240 })
      .set('x-internal-token', TOKEN)
    expect(res.status).toBe(200)
    expect(res.body.samples).toHaveLength(960)
    expect(res.body.samples[0].ts).toBe(iso(START))
    expect(res.body.samples[959].ts).toBe(iso(START + 959 * 15_000))
  })

  it('defaults to 60 minutes when minutes is omitted', async () => {
    const source = createRing(960)
    for (let i = 0; i < 960; i++) source.push(sample(i))
    const res = await request(app(source)).get('/internal/prices').set('x-internal-token', TOKEN)
    expect(res.status).toBe(200)
    expect(res.body.samples.length).toBeGreaterThan(0)
    expect(res.body.samples.every((s: Sample) => Date.parse(s.ts) > START + 14_385_000 - 3_600_000)).toBe(true)
  })
})
