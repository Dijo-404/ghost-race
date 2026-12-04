import { buildVerifyInput, fetchTopicMessages } from '@ghost/protocol/mirror'
import { verifyRound } from '@ghost/protocol/verify'
import type { VerifyInput, VerifyReport } from '@ghost/protocol/verify'
import { need } from './env.js'
import { currentId, paidPicks, tries } from './lib/e2e/api.js'
import { nextId, timesOf } from './lib/e2e/round.js'
import { renderTable } from './lib/e2e/table.js'
import type { Row } from './lib/e2e/table.js'

const POLL_MS = 15_000
const RACE_RULES = 5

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

async function loadInput(d: Deps, id: string): Promise<VerifyInput | null> {
  try {
    return await tries(d.sleep, async () => {
      const commits = await fetchTopicMessages(d.mirrorUrl, d.commitsTopic, { fetch: d.fetch })
      const rounds = await fetchTopicMessages(d.mirrorUrl, d.roundsTopic, { fetch: d.fetch })
      return buildVerifyInput(commits, rounds, id)
    })
  } catch {
    return null
  }
}

async function awaitReveal(
  d: Deps,
  id: string,
  deadlineMs: number,
): Promise<{ input: VerifyInput; report: VerifyReport } | null> {
  for (;;) {
    const input = await loadInput(d, id)
    if (input === null) return null
    const report = await verifyRound(input)
    if (input.reveal !== null || d.now() >= deadlineMs) return { input, report }
    d.out(`${id}: no reveal yet, polling`)
    await d.sleep(POLL_MS)
  }
}

function failRow(id: string, reason: string): Row {
  return { id, commit: '-', reveal: '-', rules: ['-', '-', '-', '-', '-'], note: '-', paid: null, result: `red: ${reason}`, red: true }
}

async function watchRound(d: Deps, id: string): Promise<Row> {
  const { readyMs, deadlineMs } = timesOf(id)
  d.out(`${id}: waiting for the round to close`)
  while (d.now() < readyMs) await d.sleep(Math.min(POLL_MS, readyMs - d.now()))
  const found = await awaitReveal(d, id, deadlineMs)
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
  let id = await tries(d.sleep, () => currentId(d.fetch, d.apiUrl))
  for (let i = 0; i < rounds; i++) {
    if (i > 0) id = nextId(id)
    d.out(`round ${i + 1}/${rounds}: ${id}`)
    rows.push(await watchRound(d, id))
  }
  d.out(renderTable(rows))
  return exitCode(rows, minPaid)
}

export default async function (argv: string[]) {
  const rows: Row[] = []
  process.once('SIGINT', () => {
    console.log(renderTable(rows))
    process.exit(1)
  })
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
