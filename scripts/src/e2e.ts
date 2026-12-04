import { buildVerifyInput, fetchTopicMessages } from '@ghost/protocol/mirror'
import type { MirrorMessage } from '@ghost/protocol/mirror'
import { verifyRound } from '@ghost/protocol/verify'
import type { VerifyInput, VerifyReport } from '@ghost/protocol/verify'
import { need } from './env.js'
import { currentId, paidPicks, tries } from './lib/e2e/api.js'
import { nextId, timesOf } from './lib/e2e/round.js'
import { renderTable } from './lib/e2e/table.js'
import type { Row } from './lib/e2e/table.js'

const POLL_MS = 15_000
const RACE_RULES = 5
// Settlement publishes the result a poll after it sees the reveal, so the result may trail the reveal.
const RESULT_LAG_MS = 60_000

type Feed = { commits: MirrorMessage[]; rounds: MirrorMessage[] }

export type Deps = {
  apiUrl: string
  mirrorUrl: string
  commitsTopic: string
  roundsTopic: string
  fetch: typeof fetch
  now: () => number
  sleep: (ms: number) => Promise<unknown>
  out: (line: string) => void
}

export function parseArgs(argv: string[]): { rounds: number; minPaid: number } {
  const args = { rounds: 12, minPaid: 3 }
  for (let i = 0; i < argv.length; i += 2) {
    const flag = argv[i]
    const value = argv[i + 1]
    if (flag !== '--rounds' && flag !== '--min-paid') {
      throw new Error(`Unknown flag ${flag}. Allowed: --rounds, --min-paid`)
    }
    if (value === undefined || !/^\d+$/.test(value)) throw new Error(`${flag} needs a whole number`)
    const n = Number(value)
    if (flag === '--rounds') {
      if (n < 1) throw new Error('--rounds needs at least 1')
      args.rounds = n
    } else {
      args.minPaid = n
    }
  }
  return args
}

async function pull(d: Deps, topic: string, seen: MirrorMessage[]): Promise<MirrorMessage[]> {
  const after = seen.at(-1)?.sequence ?? 0
  const fresh = await tries(d.sleep, () => fetchTopicMessages(d.mirrorUrl, topic, { afterSequence: after, fetch: d.fetch }))
  return [...seen, ...fresh]
}

async function loadInput(d: Deps, feed: Feed, id: string): Promise<VerifyInput | null> {
  try {
    feed.commits = await pull(d, d.commitsTopic, feed.commits)
    feed.rounds = await pull(d, d.roundsTopic, feed.rounds)
  } catch {
    return null
  }
  return buildVerifyInput(feed.commits, feed.rounds, id)
}

// Mirror consensus timestamps are "seconds.nanos". Unparseable values fail closed as late.
function inGrace(consensusTimestamp: string, deadlineMs: number): boolean {
  const [sec, nanos = ''] = consensusTimestamp.split('.')
  const ms = Number(sec) * 1000 + Number(nanos.padEnd(9, '0').slice(0, 3))
  return Number.isFinite(ms) && ms <= deadlineMs
}

async function awaitRound(
  d: Deps,
  feed: Feed,
  id: string,
  deadlineMs: number,
): Promise<{ input: VerifyInput; report: VerifyReport } | null> {
  for (;;) {
    const loaded = await loadInput(d, feed, id)
    if (loaded === null) return null
    const late = loaded.reveal !== null && !inGrace(loaded.reveal.ref.consensusTimestamp, deadlineMs)
    const input = late ? { ...loaded, reveal: null } : loaded
    const report = await verifyRound(input)
    const complete = input.reveal !== null && input.result !== null
    const limit = input.reveal === null ? deadlineMs : deadlineMs + RESULT_LAG_MS
    if (late || complete || d.now() >= limit) return { input, report }
    d.out(`${id}: ${input.reveal === null ? 'no reveal yet' : 'no result yet'}, polling`)
    await d.sleep(POLL_MS)
  }
}

function failRow(id: string, reason: string): Row {
  return { id, commit: '-', reveal: '-', rules: ['-', '-', '-', '-', '-'], note: '-', paid: null, result: `red: ${reason}`, red: true }
}

async function watchRound(d: Deps, feed: Feed, id: string): Promise<Row> {
  const { readyMs, deadlineMs } = timesOf(id)
  d.out(`${id}: waiting for the round to close`)
  while (d.now() < readyMs) await d.sleep(Math.min(POLL_MS, readyMs - d.now()))
  const found = await awaitRound(d, feed, id, deadlineMs)
  if (found === null) return failRow(id, 'mirror_unavailable')
  const { input, report } = found
  let paid: number | null = null
  let apiFailed = false
  try {
    paid = await tries(d.sleep, () => paidPicks(d.fetch, d.apiUrl, id))
  } catch {
    apiFailed = true
  }
  const failed = report.rules.slice(0, RACE_RULES).find((r) => !r.ok)
  const reason = failed?.reason ?? (apiFailed ? 'api_unavailable' : null)
  const note = report.rules[RACE_RULES]
  return {
    id,
    commit: String(input.commits[0]?.ref.sequence ?? '-'),
    reveal: String(input.reveal?.ref.sequence ?? '-'),
    rules: report.rules.slice(0, RACE_RULES).map((r) => (r.ok ? 'ok' : 'fail')),
    note: note ? `${note.ok ? '' : 'fail: '}${note.reason}` : '-',
    paid,
    result: reason === null ? 'green' : `red: ${reason}`,
    red: reason !== null,
  }
}

function exitCode(rows: Row[], minPaid: number): number {
  if (rows.some((r) => r.red)) return 1
  const paidRounds = rows.filter((r) => (r.paid ?? 0) > 0).length
  return paidRounds < minPaid ? 2 : 0
}

export async function runE2e(argv: string[], d: Deps, rows: Row[] = []): Promise<number> {
  const { rounds, minPaid } = parseArgs(argv)
  let id: string
  try {
    id = await tries(d.sleep, () => currentId(d.fetch, d.apiUrl))
  } catch {
    rows.push(failRow('-', 'api_unavailable'))
    d.out(renderTable(rows))
    return 1
  }
  const feed: Feed = { commits: [], rounds: [] }
  for (let i = 0; i < rounds; i++) {
    if (i > 0) id = nextId(id)
    d.out(`round ${i + 1}/${rounds}: ${id}`)
    rows.push(await watchRound(d, feed, id))
  }
  d.out(renderTable(rows))
  return exitCode(rows, minPaid)
}

export function interruptHandler(rows: Row[], out: (line: string) => void, exit: (code: number) => void): () => void {
  return () => {
    out(renderTable(rows))
    exit(1)
  }
}

export default async function (argv: string[]) {
  const rows: Row[] = []
  process.once('SIGINT', interruptHandler(rows, (line) => console.log(line), (code) => process.exit(code)))
  const code = await runE2e(argv, {
    apiUrl: need('API_URL').replace(/\/+$/, ''),
    mirrorUrl: need('MIRROR_NODE_URL'),
    commitsTopic: need('TOPIC_COMMITS'),
    roundsTopic: need('TOPIC_ROUNDS'),
    fetch,
    now: () => Date.now(),
    sleep: (ms) => new Promise((done) => setTimeout(done, ms)),
    out: (line) => console.log(line),
  }, rows)
  // run.ts resets process.exitCode to 0 once a script returns, so exit here.
  if (code !== 0) process.exit(code)
}
