import { describe, expect, it } from 'vitest'
import { runWatch } from './watch.js'

const NOW = Date.parse('2026-12-05T12:00:00Z')
const SEC = NOW / 1000
const API = 'https://api.test'
const MIRROR = 'https://mirror.test'
const TOPIC = '0.0.1001'
const ENV = { API_URL: API, TOPIC_COMMITS: TOPIC, MIRROR_NODE_URL: MIRROR }

const encode = (body: unknown): string => Buffer.from(JSON.stringify(body)).toString('base64')
const message = (seq: number, ageSec: number) => ({
  sequence_number: seq,
  consensus_timestamp: `${SEC - ageSec}.000000000`,
  message: encode({ v: 1, type: 'commit', game: 'race', id: `r-${seq}`, ghost: 'moth.x.eth' }),
})
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status })

function world(overrides: Record<string, () => Response> = {}) {
  const calls: { url: string; redirect?: RequestInit['redirect'] }[] = []
  const routes: Record<string, () => Response> = {
    [`${API}/api/health`]: () => json(200, { ok: true, version: '0.1.0', db: true, mirror: true, ghost: true, settlement: true }),
    [`${MIRROR}/api/v1/topics/${TOPIC}/messages`]: () =>
      json(200, { messages: [message(1, 3600), message(2, 60)], links: { next: null } }),
    ...overrides,
  }
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    calls.push({ url, redirect: init?.redirect })
    const key = Object.keys(routes).find((k) => url.startsWith(k))
    if (key === undefined) throw new Error(`no route for ${url}`)
    return routes[key]!()
  }) as typeof fetch
  const lines: string[] = []
  const summaries: string[] = []
  const deps = {
    fetch: fetchFn,
    now: () => NOW,
    log: (line: string) => lines.push(line),
    summary: (markdown: string) => summaries.push(markdown),
  }
  return { deps, calls, lines, summaries }
}

const run = (env: Record<string, string | undefined>, over: Parameters<typeof world>[0] = {}) => {
  const w = world(over)
  return { ...w, code: () => runWatch({ ...w.deps, env }) }
}

describe('watch', () => {
  it('exits 0 with PASS for api and freshness when everything is healthy', async () => {
    const w = run({ ...ENV, WATCH_UNTIL: '2026-12-10' })
    expect(await w.code()).toBe(0)
    expect(w.lines.map((l) => l.split(':')[0])).toEqual(['PASS api', 'PASS freshness'])
    expect(w.summaries[0]).toContain('| api | PASS |')
  })

  it('sends every request with redirects refused', async () => {
    const w = run(ENV)
    await w.code()
    expect(w.calls.length).toBeGreaterThanOrEqual(2)
    expect(w.calls.every((c) => c.redirect === 'error')).toBe(true)
  })

  it('probes ghost and settlement only through the api, never directly', async () => {
    const w = run(ENV)
    await w.code()
    expect(w.calls.map((c) => c.url).filter((u) => u.includes('ghost.test') || u.includes('settle.test'))).toEqual([])
  })

  it('exits 1 and names ghost when the api reports ghost down', async () => {
    const w = run(ENV, { [`${API}/api/health`]: () => json(200, { ok: false, db: true, mirror: true, ghost: false, settlement: true }) })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL api: ghost not up'))).toBe(true)
    expect(w.lines.some((l) => l.startsWith('PASS freshness'))).toBe(true)
  })

  it('exits 1 and names settlement when the api reports settlement down', async () => {
    const w = run(ENV, { [`${API}/api/health`]: () => json(200, { ok: false, db: true, mirror: true, ghost: true, settlement: false }) })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL api: settlement not up'))).toBe(true)
  })

  it('exits 1 when the api omits the ghost and settlement flags', async () => {
    const w = run(ENV, { [`${API}/api/health`]: () => json(200, { ok: true, db: true, mirror: true }) })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL api: ghost and settlement not up'))).toBe(true)
  })

  it('exits 1 when the api health returns 500', async () => {
    const w = run(ENV, { [`${API}/api/health`]: () => json(500, { ok: false }) })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL api: HTTP 500'))).toBe(true)
  })

  it('exits 1 when the api answers with a body that is not JSON', async () => {
    const w = run(ENV, { [`${API}/api/health`]: () => new Response('<html>oops</html>', { status: 200 }) })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL api: not JSON'))).toBe(true)
  })

  it('exits 1 when the newest commit is 7 minutes old', async () => {
    const w = run(ENV, {
      [`${MIRROR}/api/v1/topics/${TOPIC}/messages`]: () =>
        json(200, { messages: [message(1, 3600), message(2, 420)], links: { next: null } }),
    })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL freshness') && l.includes('420 s old'))).toBe(true)
  })

  it('exits 1 for a paused ghost: the api still reports ghost up, so only the stale commit fails', async () => {
    const w = run(ENV, {
      [`${MIRROR}/api/v1/topics/${TOPIC}/messages`]: () =>
        json(200, { messages: [message(1, 3600), message(2, 900)], links: { next: null } }),
    })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('PASS api'))).toBe(true)
    expect(w.lines.some((l) => l.startsWith('FAIL freshness'))).toBe(true)
  })

  it('exits 1 when the topic has no messages', async () => {
    const w = run(ENV, {
      [`${MIRROR}/api/v1/topics/${TOPIC}/messages`]: () => json(200, { messages: [], links: { next: null } }),
    })
    expect(await w.code()).toBe(1)
    expect(w.lines.some((l) => l.startsWith('FAIL freshness'))).toBe(true)
  })

  it('exits 1 and names MIRROR_NODE_URL when it is missing', async () => {
    const w = run({ ...ENV, MIRROR_NODE_URL: undefined })
    expect(await w.code()).toBe(1)
    expect(w.lines.join('\n')).toContain('MIRROR_NODE_URL')
    expect(w.calls).toHaveLength(0)
  })

  it('exits 0 with "watch ended" and no checks after WATCH_UNTIL', async () => {
    const w = world()
    const code = await runWatch({ ...w.deps, now: () => Date.parse('2026-12-11T00:00:00Z'), env: { ...ENV, WATCH_UNTIL: '2026-12-10' } })
    expect(code).toBe(0)
    expect(w.lines).toEqual(['watch ended'])
    expect(w.calls).toHaveLength(0)
  })
})
