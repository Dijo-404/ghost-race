import { appendFileSync } from 'node:fs'
import { fetchTopicMessages } from '@ghost/protocol/mirror'
import './env.js'

export type WatchDeps = {
  env: Record<string, string | undefined>
  fetch: typeof fetch
  now: () => number
  log: (line: string) => void
  summary: (markdown: string) => void
}

type Result = { name: string; ok: boolean; detail: string }

const TIMEOUT_MS = 10_000
const FRESH_MS = 6 * 60_000
const DAY_MS = 86_400_000
const DATE = /^\d{4}-\d{2}-\d{2}$/
const CONSENSUS = /^(\d+)\.(\d{9})$/

const cell = (text: string): string => text.replace(/\|/g, '\\|')
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

function required(env: WatchDeps['env'], name: string): string {
  const value = env[name]
  if (!value) throw new Error(`Missing ${name}. Set it in the repo-root .env (copy .env.example and fill in the value).`)
  return value
}

function millis(consensusTimestamp: string): number {
  const m = CONSENSUS.exec(consensusTimestamp)
  if (!m) throw new Error(`bad consensus timestamp from Mirror Node: ${consensusTimestamp}`)
  return Number(m[1]) * 1000 + Math.floor(Number(m[2]) / 1e6)
}

async function health(
  deps: WatchDeps,
  name: string,
  url: string,
  problem: (body: Record<string, unknown>) => string | undefined = () => undefined,
): Promise<Result> {
  try {
    const res = await deps.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
    const raw = await res.text()
    const shown = raw.replace(/\s+/g, ' ').slice(0, 200)
    if (res.status !== 200) return { name, ok: false, detail: `HTTP ${res.status} ${shown}` }
    let body: unknown
    try {
      body = JSON.parse(raw)
    } catch {
      return { name, ok: false, detail: `not JSON: ${shown}` }
    }
    if (!isObject(body) || body.ok !== true) return { name, ok: false, detail: `ok is not true: ${shown}` }
    const why = problem(body)
    return why === undefined ? { name, ok: true, detail: `HTTP 200 ${shown}` } : { name, ok: false, detail: `${why}: ${shown}` }
  } catch (err) {
    return { name, ok: false, detail: `${url} failed: ${String(err)}` }
  }
}

async function freshness(deps: WatchDeps, mirror: string, topic: string): Promise<Result> {
  const mirrorFetch: typeof fetch = (url) => deps.fetch(url, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) })
  try {
    const messages = await fetchTopicMessages(mirror, topic, { fetch: mirrorFetch })
    if (messages.length === 0) return { name: 'freshness', ok: false, detail: `no messages on topic ${topic} yet` }
    const newest = messages.reduce((a, b) => (millis(b.consensusTimestamp) > millis(a.consensusTimestamp) ? b : a))
    const ageMs = deps.now() - millis(newest.consensusTimestamp)
    return {
      name: 'freshness',
      ok: ageMs <= FRESH_MS,
      detail: `newest commit seq ${newest.sequence} at ${newest.consensusTimestamp} is ${Math.round(ageMs / 1000)} s old (limit ${FRESH_MS / 1000} s)`,
    }
  } catch (err) {
    return { name: 'freshness', ok: false, detail: `mirror check failed: ${String(err)}` }
  }
}

export async function runWatch(over: Partial<WatchDeps> = {}): Promise<number> {
  const deps: WatchDeps = {
    env: process.env,
    fetch: (url, init) => fetch(url, init),
    now: () => Date.now(),
    log: (line) => console.log(line),
    summary: (markdown) => {
      const file = process.env.GITHUB_STEP_SUMMARY
      if (file) appendFileSync(file, markdown)
    },
    ...over,
  }
  const until = deps.env.WATCH_UNTIL || '2026-12-10'
  const end = DATE.test(until) ? Date.parse(`${until}T00:00:00Z`) + DAY_MS : NaN
  if (Number.isNaN(end)) {
    deps.log(`FAIL config: WATCH_UNTIL must be a YYYY-MM-DD date, got ${until}`)
    return 1
  }
  if (deps.now() >= end) {
    deps.log('watch ended')
    return 0
  }

  let cfg: { ghost: string; settlement: string; api: string; topic: string; mirror: string }
  try {
    cfg = {
      ghost: required(deps.env, 'GHOST_URL'),
      settlement: required(deps.env, 'SETTLEMENT_URL'),
      api: deps.env.API_URL || 'http://localhost:8003',
      topic: required(deps.env, 'TOPIC_COMMITS'),
      mirror: required(deps.env, 'MIRROR_NODE_URL'),
    }
  } catch (err) {
    deps.log(`FAIL config: ${(err as Error).message}`)
    return 1
  }

  const results: Result[] = [
    await health(deps, 'ghost', `${cfg.ghost}/health`, (b) => {
      if (b.paused === true) return 'ghost paused'
      if (b.paused !== false) return 'paused is not a boolean'
      return undefined
    }),
    await health(deps, 'settlement', `${cfg.settlement}/health`),
    await health(deps, 'api', `${cfg.api}/api/health`),
    await freshness(deps, cfg.mirror, cfg.topic),
  ]

  for (const r of results) deps.log(`${r.ok ? 'PASS' : 'FAIL'} ${r.name}: ${r.detail}`)
  const table = results.map((r) => `| ${r.name} | ${r.ok ? 'PASS' : 'FAIL'} | ${cell(r.detail)} |`)
  deps.summary(['## Uptime', '', '| Check | Result | Detail |', '| --- | --- | --- |', ...table, ''].join('\n'))
  return results.every((r) => r.ok) ? 0 : 1
}

export default async function () {
  const code = await runWatch()
  if (code !== 0) throw new Error('watch failed, see FAIL lines above')
}
