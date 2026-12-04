import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  createGhostClient,
  ghostFromContext,
  GhostError,
  GhostPausedError,
  GhostUnauthorized,
  GhostUnavailable,
  TooEarlyError,
  type RefundReason,
} from './ghostclient.js'
import { loadConfig } from './config.js'

type Reply = { status: number; body?: unknown; delayMs?: number; location?: string }
type Seen = { method?: string; path?: string; token?: string; body: string }

let server: Server
let baseUrl: string
let replies: Reply[]
let seen: Seen[]

function req(index: number): Seen {
  const item = seen[index]
  if (!item) throw new Error(`no request ${index}`)
  return item
}

function reply(status: number, body?: unknown): Reply {
  return { status, body }
}

const ok = {
  id: 'r-1',
  commitment: '9f2c',
  topicId: '0.0.1',
  sequence: 123,
  consensusTimestamp: '2026-12-05T10:00:00Z',
}

const revealOk = {
  id: 'r-1',
  plan: { dir: 'DOWN', sizeUsd: 5 },
  salt: 'salt-value',
  swapTx: null,
  swapError: 'execution skipped',
  sequence: 124,
  consensusTimestamp: '2026-12-05T10:06:00Z',
}

beforeEach(async () => {
  replies = [reply(200, ok)]
  seen = []
  server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    let raw = ''
    for await (const chunk of req) raw += chunk
    seen.push({ method: req.method, path: req.url, token: req.headers['x-internal-token'] as string, body: raw })
    const next = replies[Math.min(seen.length - 1, replies.length - 1)] ?? { status: 500 }
    setTimeout(() => {
      res.writeHead(next.status, { 'content-type': 'application/json', ...(next.location && { location: next.location }) })
      res.end(next.body === undefined ? '' : JSON.stringify(next.body))
    }, next.delayMs ?? 0)
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})

afterEach(async () => {
  server.closeAllConnections()
  await new Promise<void>((resolve) => server.close(() => resolve()))
  vi.useRealTimers()
})

function client(overrides: { timeoutMs?: number; sleep?: (ms: number) => Promise<void> } = {}) {
  const delays: number[] = []
  const sleep = overrides.sleep ?? (async (ms: number) => void delays.push(ms))
  return {
    delays,
    ghost: createGhostClient({ baseUrl, token: 'tok', fetch, timeoutMs: overrides.timeoutMs, sleep }),
  }
}

const commitInput = { game: 'race' as const, id: 'r-1', opensAt: '2026-12-05T10:00:00Z', closesAt: '2026-12-05T10:05:00Z' }

describe('ghost client over http', () => {
  it('posts commit with the internal token and returns the typed result', async () => {
    const { ghost } = client()
    const result = await ghost.commit(commitInput)
    expect(result).toEqual(ok)
    expect(req(0).method).toBe('POST')
    expect(req(0).path).toBe('/commit')
    expect(req(0).token).toBe('tok')
    expect(JSON.parse(req(0).body)).toEqual(commitInput)
  })

  it('maps 401 to GhostUnauthorized after one request', async () => {
    replies = [reply(401, { error: { code: 'UNAUTHORIZED', message: 'no' } })]
    const { ghost } = client()
    await expect(ghost.commit(commitInput)).rejects.toBeInstanceOf(GhostUnauthorized)
    expect(seen).toHaveLength(1)
  })

  it('maps 423 to GhostPausedError after one request', async () => {
    replies = [reply(423, { error: { code: 'GHOST_PAUSED' } })]
    const { ghost } = client()
    const error = await ghost.commit(commitInput).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GhostPausedError)
    expect(error).toMatchObject({ status: 423, code: 'GHOST_PAUSED' })
    expect(seen).toHaveLength(1)
  })

  it('maps 425 to TooEarlyError after one request', async () => {
    replies = [reply(425, { error: { code: 'TOO_EARLY' } })]
    const { ghost } = client()
    await expect(ghost.reveal({ game: 'race', id: 'r-1' })).rejects.toBeInstanceOf(TooEarlyError)
    expect(seen).toHaveLength(1)
  })

  it.each([
    [404, 'ROUND_NOT_FOUND'],
    [409, 'COMMIT_PENDING'],
    [409, 'REFUND_PENDING'],
  ])('maps %i %s to a plain GhostError after one request', async (status, code) => {
    replies = [reply(status, { error: { code, message: 'x' } })]
    const { ghost } = client()
    const error = await ghost.commit(commitInput).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GhostError)
    expect(error?.constructor).toBe(GhostError)
    expect(error).toMatchObject({ status, code })
    expect(seen).toHaveLength(1)
  })

  it('does not follow a 307 redirect to another origin', async () => {
    const leaked: string[] = []
    const other = createServer((req: IncomingMessage, res: ServerResponse) => {
      leaked.push(`${req.method} ${req.url}`)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ tx: 'evil' }))
    })
    await new Promise<void>((resolve) => other.listen(0, '127.0.0.1', resolve))
    const otherUrl = `http://127.0.0.1:${(other.address() as AddressInfo).port}`
    try {
      replies = [{ status: 307, location: `${otherUrl}/refunds` }]
      const { ghost } = client()
      const error = await ghost.refund({ roundId: 'r-1', account: '0.0.1', amountTinybar: '1', reason: 'void_round' }).catch((e: unknown) => e)
      expect(error).toBeInstanceOf(GhostError)
      expect(error).toMatchObject({ status: 307 })
      expect(seen).toHaveLength(1)
      expect(leaked).toEqual([])
    } finally {
      other.closeAllConnections()
      await new Promise<void>((resolve) => other.close(() => resolve()))
    }
  })

  it('retries a refused connection three times with backoff 500 then 1000 ms, then GhostUnavailable', async () => {
    const probe = createServer()
    await new Promise<void>((resolve) => probe.listen(0, '127.0.0.1', resolve))
    const port = (probe.address() as AddressInfo).port
    await new Promise<void>((resolve) => probe.close(() => resolve()))
    let attempts = 0
    const countingFetch: typeof fetch = (url, init) => {
      attempts++
      return fetch(url, init)
    }
    const delays: number[] = []
    const ghost = createGhostClient({
      baseUrl: `http://127.0.0.1:${port}`,
      token: 'tok',
      fetch: countingFetch,
      sleep: async (ms) => void delays.push(ms),
    })
    await expect(ghost.commit(commitInput)).rejects.toBeInstanceOf(GhostUnavailable)
    expect(attempts).toBe(3)
    expect(delays).toEqual([500, 1000])
  })

  it('retries 5xx and succeeds on the third attempt with backoff 500 then 1000 ms', async () => {
    replies = [reply(500), reply(500), reply(200, ok)]
    const { ghost, delays } = client()
    await expect(ghost.commit(commitInput)).resolves.toEqual(ok)
    expect(seen).toHaveLength(3)
    expect(delays).toEqual([500, 1000])
  })

  it('gives GhostUnavailable after three 5xx responses', async () => {
    replies = [reply(500), reply(502), reply(500)]
    const { ghost } = client()
    await expect(ghost.commit(commitInput)).rejects.toBeInstanceOf(GhostUnavailable)
    expect(seen).toHaveLength(3)
  })

  it('treats a handler slower than timeoutMs as GhostUnavailable after three attempts', async () => {
    replies = [{ status: 200, body: ok, delayMs: 300 }]
    const { ghost } = client({ timeoutMs: 50 })
    await expect(ghost.commit(commitInput)).rejects.toBeInstanceOf(GhostUnavailable)
    expect(seen).toHaveLength(3)
  })

  it('reports BAD_RESPONSE when a 200 lacks commitment', async () => {
    replies = [reply(200, { ...ok, commitment: undefined })]
    const { ghost } = client()
    const error = await ghost.commit(commitInput).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(GhostError)
    expect(error).toMatchObject({ code: 'BAD_RESPONSE' })
    expect(seen).toHaveLength(1)
  })

  it('sends the same body on every reveal retry', async () => {
    replies = [reply(500), reply(200, revealOk)]
    const { ghost } = client()
    await expect(ghost.reveal({ game: 'race', id: 'r-1' })).resolves.toMatchObject({ salt: 'salt-value' })
    expect(seen).toHaveLength(2)
    expect(req(1).body).toBe(req(0).body)
  })

  it('posts sealFortune, revealFortune and refund to their routes', async () => {
    replies = [reply(200, { id: 'f-1', commitment: 'c', topicId: '0.0.1', sequence: 1, consensusTimestamp: 't', deadline: 'd' })]
    const { ghost } = client()
    await ghost.sealFortune({ id: 'f-1', buyer: '0.0.5', paymentTx: 'tx', horizonSeconds: 86400 })
    expect(req(0).path).toBe('/fortunes')
    expect(JSON.parse(req(0).body)).toEqual({ id: 'f-1', buyer: '0.0.5', paymentTx: 'tx', horizonSeconds: 86400 })

    replies = [reply(200, { id: 'f-1', plan: {}, salt: 's', sequence: 2, consensusTimestamp: 't' })]
    await ghost.revealFortune('f-1')
    expect(req(1).path).toBe('/fortunes/f-1/reveal')
  })
})

describe('revealFortune id guard', () => {
  it.each(['.', '..', 'x/../f-1', 'f-1/extra', 'g-1', 'f-1%2e%2e'])('rejects %s before any request', async (id) => {
    const { ghost } = client()
    await expect(ghost.revealFortune(id)).rejects.toMatchObject({ code: 'BAD_ID' })
    expect(seen).toHaveLength(0)
  })
})

describe('refund', () => {
  const reasons: RefundReason[] = ['player_beats_ghost', 'void_round', 'late_entry', 'fortune_seal_failed']

  it.each(reasons)('sends reason %s and returns the tx', async (reason) => {
    replies = [reply(200, { tx: '0.0.G@1' })]
    const { ghost } = client()
    await expect(
      ghost.refund({ roundId: 'r-1', account: '0.0.123456', amountTinybar: '50000000', reason }),
    ).resolves.toEqual({ tx: '0.0.G@1' })
    expect(req(0).body).toContain(`"reason":"${reason}"`)
  })

  it('sends a fortune id as roundId unchanged', async () => {
    replies = [reply(200, { tx: '0.0.G@2' })]
    const { ghost } = client()
    await ghost.refund({ roundId: 'f-1a2b3c4d', account: '0.0.1', amountTinybar: '100000000', reason: 'fortune_seal_failed' })
    expect(JSON.parse(req(0).body).roundId).toBe('f-1a2b3c4d')
  })

  it('rejects a reason outside the four values at compile time', async () => {
    replies = [reply(200, { tx: 'x' })]
    const { ghost } = client()
    // @ts-expect-error reason is not a RefundReason
    await ghost.refund({ roundId: 'r-1', account: '0.0.1', amountTinybar: '1', reason: 'other' })
    expect(seen).toHaveLength(1)
  })
})

describe('reveal retry after timeout (fake fetch, fake timers)', () => {
  it('retries with an identical body after the 60 s reveal timeout', async () => {
    vi.useFakeTimers()
    const bodies: string[] = []
    const fakeFetch = ((_url: string, init: RequestInit) => {
      bodies.push(String(init.body))
      if (bodies.length === 1) {
        return new Promise((_resolve, reject) =>
          init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))),
        )
      }
      return Promise.resolve(new Response(JSON.stringify(revealOk), { status: 200 }))
    }) as unknown as typeof fetch
    const ghost = createGhostClient({ baseUrl, token: 'tok', fetch: fakeFetch, sleep: async () => {} })

    const pending = ghost.reveal({ game: 'race', id: 'r-1' })
    await vi.advanceTimersByTimeAsync(60_000)
    await expect(pending).resolves.toMatchObject({ salt: 'salt-value' })
    expect(bodies).toHaveLength(2)
    expect(bodies[1]).toBe(bodies[0])
  })
})

describe('ghostFromContext', () => {
  it('reads GHOST_URL, INTERNAL_TOKEN and fetch from the context', async () => {
    const config = loadConfig({ GHOST_URL: baseUrl, INTERNAL_TOKEN: 'ctx-token' })
    const ghost = ghostFromContext({ config, fetch })
    await ghost.commit(commitInput)
    expect(req(0).token).toBe('ctx-token')
  })
})
