import { describe, expect, it } from 'vitest'
import { commitmentOf } from '@ghost/protocol/hash'
import { interruptHandler, parseArgs, runE2e } from './e2e.js'
import type { Deps } from './e2e.js'
import { nextId } from './lib/e2e/round.js'
import { renderTable } from './lib/e2e/table.js'
import type { Row } from './lib/e2e/table.js'

const GHOST = 'moth.test.eth'
const COMMITS = '0.0.1001'
const ROUNDS = '0.0.1002'
const START = Date.parse('2026-12-05T10:00:00Z')
const SALT = '1'.repeat(64)
const PLAN = { dir: 'DOWN' as const, pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 }

type Fixture = {
  current: string
  picks: Record<string, unknown[]>
  topics: Record<string, unknown[]>
}

const encode = (body: unknown): string => Buffer.from(JSON.stringify(body)).toString('base64')
const message = (seq: number, sec: number, body: unknown) => ({
  sequence_number: seq,
  consensus_timestamp: `${sec}.000000000`,
  message: typeof body === 'string' ? body : encode(body),
})
const iso = (ms: number) => new Date(ms).toISOString()

function ids(count: number): string[] {
  const out = [`r-${iso(START + 5 * 60_000).slice(0, 16)}Z`]
  for (let i = 1; i < count; i++) out.push(nextId(out[i - 1]!))
  return out
}

// One round's messages: commit at T-60 s, reveal `revealAfter` seconds after close (default 30), result 15 s after the reveal.
// Quotes sit on the rounds topic.
async function roundMessages(id: string, seq: number, opts: { tamper?: boolean; reveal?: boolean; revealAfter?: number } = {}) {
  const opensMs = Date.parse(`${id.slice(2, 18)}:00Z`)
  const opensSec = opensMs / 1000
  const closesSec = opensSec + 300
  const revealSec = closesSec + (opts.revealAfter ?? 30)
  const resultSec = revealSec + 15
  const commitment = await commitmentOf(PLAN, SALT)
  const commit = {
    v: 1,
    type: 'commit',
    game: 'race',
    id,
    ghost: GHOST,
    commitment: opts.tamper ? 'f'.repeat(64) : commitment,
    opensAt: iso(opensMs),
    closesAt: iso(opensMs + 300_000),
  }
  const commits = [message(seq, opensSec - 60, commit)]
  if (opts.reveal !== false) {
    commits.push(
      message(seq + 1, revealSec, { v: 1, type: 'reveal', game: 'race', id, plan: PLAN, salt: SALT, swapTx: null, swapError: 'no_route' }),
    )
  }
  const rounds = [
    message(seq + 2, opensSec + 1, { v: 1, type: 'quote', id, phase: 'open', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut: '3412550000', quoteId: `q-o-${seq}`, requestedAt: iso(opensMs) }),
    message(seq + 3, closesSec - 1, { v: 1, type: 'quote', id, phase: 'close', chainId: 1, tokenIn: 'WETH', tokenOut: 'USDC', amountIn: '1000000000000000000', amountOut: '3408400000', quoteId: `q-c-${seq}`, requestedAt: iso(closesSec * 1000 - 1000) }),
    message(seq + 4, resultSec, { v: 1, type: 'result', id, status: 'ok', moveBps: -12, flat: false, ghostDir: 'DOWN', ghostCorrect: true, brier: 0.1444 }),
  ]
  return { commits, rounds }
}

async function fixture(
  count: number,
  opts: {
    tamperAt?: number
    noRevealAt?: number
    revealAfter?: { at: number; sec: number }
    junkAt?: number
    paidAt?: number[]
    freeAt?: number[]
  } = {},
): Promise<Fixture> {
  const list = ids(count)
  const topics: Record<string, unknown[]> = { [COMMITS]: [], [ROUNDS]: [] }
  const picks: Record<string, unknown[]> = {}
  let seq = 1
  for (let i = 0; i < list.length; i++) {
    const id = list[i]!
    const built = await roundMessages(id, seq, {
      tamper: i === opts.tamperAt,
      reveal: i !== opts.noRevealAt,
      revealAfter: opts.revealAfter?.at === i ? opts.revealAfter.sec : undefined,
    })
    topics[COMMITS]!.push(...built.commits)
    topics[ROUNDS]!.push(...built.rounds)
    seq += 10
    const paymentTx = opts.freeAt?.includes(i) ? 'free-abc' : '0.0.5@1.000000000'
    picks[id] = opts.paidAt?.includes(i) || opts.freeAt?.includes(i)
      ? [{ player: '0.0.5', choice: 'UP', paymentTx, outcome: 'player_beats_ghost' }]
      : []
  }
  if (opts.junkAt !== undefined) topics[COMMITS]!.push(message(999, 1, 'bm90IGpzb24='))
  return { current: list[0]!, picks, topics }
}

type Clock = { t: number }

// Shows each Mirror message only once the fake clock passes its consensus time, and honors sequencenumber=gt:N.
// Each call advances the clock by `latencyMs` first, as a slow Mirror Node would.
function fakeFetch(f: Fixture, clock: Clock, latencyMs: number): typeof fetch {
  const reply = (status: number, body: unknown) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
  type Raw = { consensus_timestamp: string; sequence_number: number }
  const seconds = (m: Raw) => Number(m.consensus_timestamp.split('.')[0]) * 1000
  return (async (input: string | URL | Request) => {
    clock.t += latencyMs
    const url = new URL(String(input))
    if (url.pathname === '/api/rounds/current') return reply(200, { id: f.current })
    const round = /^\/api\/rounds\/(r-[^/]+)$/.exec(url.pathname)
    if (round) {
      const id = round[1]!
      if (!(id in f.picks)) return reply(404, { error: { code: 'ROUND_NOT_FOUND' } })
      return reply(200, { id, state: 'revealed', picks: f.picks[id] })
    }
    const topic = /^\/api\/v1\/topics\/([\d.]+)\/messages$/.exec(url.pathname)
    if (topic) {
      const after = Number(/gt:(\d+)/.exec(url.searchParams.get('sequencenumber') ?? '')?.[1] ?? 0)
      const messages = ((f.topics[topic[1]!] ?? []) as Raw[]).filter((m) => seconds(m) <= clock.t && m.sequence_number > after)
      return reply(200, { messages, links: { next: null } })
    }
    return reply(404, {})
  }) as typeof fetch
}

// Answers requests whose path matches `path` with `reply`, and sends the rest to `inner`.
function routed(inner: typeof fetch, path: RegExp, reply: () => Response): typeof fetch {
  return (async (input: string | URL | Request) => {
    if (path.test(new URL(String(input)).pathname)) return reply()
    return inner(input)
  }) as typeof fetch
}

function harness(f: Fixture, startMs = START, latencyMs = 0) {
  const clock: Clock = { t: startMs }
  const lines: string[] = []
  const d: Deps = {
    apiUrl: 'https://api.test',
    mirrorUrl: 'https://mirror.test',
    commitsTopic: COMMITS,
    roundsTopic: ROUNDS,
    fetch: fakeFetch(f, clock, latencyMs),
    now: () => clock.t,
    sleep: async (ms: number) => {
      clock.t += ms
    },
    out: (line: string) => lines.push(line),
  }
  return { d, lines }
}

describe('round and argument helpers', () => {
  it('steps to the next 5-minute round ID', () => {
    expect(nextId('r-2026-12-05T10:05Z')).toBe('r-2026-12-05T10:10Z')
    expect(nextId('r-2026-12-31T23:55Z')).toBe('r-2027-01-01T00:00Z')
  })

  it('parses --rounds and --min-paid with defaults 12 and 3', () => {
    expect(parseArgs([])).toEqual({ rounds: 12, minPaid: 3 })
    expect(parseArgs(['--rounds', '1', '--min-paid', '0'])).toEqual({ rounds: 1, minPaid: 0 })
  })

  it('rejects unknown flags and bad numbers', () => {
    expect(() => parseArgs(['--speed', '1'])).toThrow('Unknown flag --speed')
    expect(() => parseArgs(['--rounds'])).toThrow('needs a whole number')
    expect(() => parseArgs(['--rounds', '0'])).toThrow('at least 1')
    expect(() => parseArgs(['--min-paid', '-1'])).toThrow('whole number')
  })

  it('renders the table with a row per round', () => {
    const table = renderTable([
      { id: 'r-2026-12-05T10:05Z', commit: '3', reveal: '4', rules: ['ok', 'ok', 'ok', 'ok', 'ok'], note: 'swap_skipped', paid: 1, result: 'green', red: false },
    ])
    expect(table).toContain('| Round | Commit | Reveal | R1 | R2 | R3 | R4 | R5 | Rule 6 | Paid | Result |')
    expect(table).toContain('| r-2026-12-05T10:05Z | 3 | 4 | ok | ok | ok | ok | ok | swap_skipped | 1 | green |')
  })
})

describe('runE2e', () => {
  it('turns a good round green and exits 0 with --min-paid 0', async () => {
    const f = await fixture(1, { paidAt: [0] })
    const { d, lines } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(0)
    expect(rows[0]).toMatchObject({ red: false, result: 'green', paid: 1 })
    expect(lines.some((l) => l.includes('| green |'))).toBe(true)
  })

  it('shows a tampered commitment as red commitment_mismatch and exits 1', async () => {
    const f = await fixture(1, { tamperAt: 0 })
    const { d } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(1)
    expect(rows[0]).toMatchObject({ red: true, result: 'red: commitment_mismatch' })
  })

  it('shows a missing reveal as red reveal_missing once the grace ends and exits 1', async () => {
    const f = await fixture(1, { noRevealAt: 0 })
    const { d } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(1)
    expect(rows[0]).toMatchObject({ red: true, result: 'red: reveal_missing', reveal: '-' })
  })

  it('rejects a reveal that lands just after the grace, even when Mirror polls are slow', async () => {
    const f = await fixture(1, { revealAfter: { at: 0, sec: 605 }, paidAt: [0] })
    const { d } = harness(f, START, 300)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(1)
    expect(rows[0]).toMatchObject({ red: true, result: 'red: reveal_missing', reveal: '-' })
  })

  it('keeps a reveal that lands just inside the grace green under the same slow polls', async () => {
    const f = await fixture(1, { revealAfter: { at: 0, sec: 590 }, paidAt: [0] })
    const { d } = harness(f, START, 300)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(0)
    expect(rows[0]).toMatchObject({ red: false, result: 'green' })
  })

  it('skips a non-JSON Mirror message and stays green', async () => {
    const f = await fixture(1, { junkAt: 0, paidAt: [0] })
    const { d } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(0)
    expect(rows[0]).toMatchObject({ red: false, result: 'green' })
  })

  it('keeps a round green when the result lands after the reveal, polling until both exist', async () => {
    const f = await fixture(1, { revealAfter: { at: 0, sec: 70 }, paidAt: [0] })
    const { d, lines } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(0)
    expect(rows[0]).toMatchObject({ red: false, result: 'green' })
    expect(lines.some((l) => l.includes('no result yet'))).toBe(true)
  })

  it('does not count a free pick as paid, so --min-paid 1 exits 2', async () => {
    const f = await fixture(1, { freeAt: [0] })
    const { d } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '1'], d, rows)).toBe(2)
    expect(rows[0]).toMatchObject({ red: false, paid: 0 })
  })

  it('shows red api_unavailable and exits 1 when the current round cannot be read', async () => {
    const f = await fixture(1)
    f.current = 'r-not-a-round'
    const { d, lines } = harness(f)
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1'], d, rows)).toBe(1)
    expect(rows[0]).toMatchObject({ red: true, result: 'red: api_unavailable', id: '-' })
    expect(lines.at(-1)).toContain('red: api_unavailable')
  })

  it('exits 2 for 12 rounds with 2 paid rounds by default, 0 with --min-paid 0', async () => {
    const f = await fixture(12, { paidAt: [0, 5] })
    const first = harness(f)
    expect(await runE2e(['--rounds', '12'], first.d)).toBe(2)
    const second = harness(f)
    expect(await runE2e(['--rounds', '12', '--min-paid', '0'], second.d)).toBe(0)
  })

  it('prints the final table, ending in the red reason, when a round is red', async () => {
    const f = await fixture(2, { tamperAt: 1, paidAt: [0, 1] })
    const { d, lines } = harness(f)
    expect(await runE2e(['--rounds', '2', '--min-paid', '0'], d)).toBe(1)
    expect(lines.at(-1)).toContain('red: commitment_mismatch')
  })

  it('shows red mirror_unavailable after the Mirror retries fail and exits 1', async () => {
    const f = await fixture(1, { paidAt: [0] })
    const { d } = harness(f)
    let attempts = 0
    d.fetch = routed(d.fetch, /^\/api\/v1\/topics\//, () => {
      attempts++
      throw new TypeError('fetch failed')
    })
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(1)
    expect(rows[0]).toMatchObject({ red: true, result: 'red: mirror_unavailable', commit: '-', reveal: '-' })
    expect(attempts).toBeGreaterThanOrEqual(4)
  }, 20_000)

  it('stays green when Mirror fails twice and then answers, within the retries', async () => {
    const f = await fixture(1, { paidAt: [0] })
    const { d } = harness(f)
    const inner = d.fetch
    let failures = 2
    d.fetch = (async (input: string | URL | Request) => {
      if (/^\/api\/v1\/topics\//.test(new URL(String(input)).pathname) && failures-- > 0) throw new TypeError('fetch failed')
      return inner(input)
    }) as typeof fetch
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(0)
    expect(rows[0]).toMatchObject({ red: false, result: 'green' })
  })

  it('shows red api_unavailable when the round API keeps failing and exits 1', async () => {
    const f = await fixture(1, { paidAt: [0] })
    const { d } = harness(f)
    d.fetch = routed(d.fetch, /^\/api\/rounds\/r-/, () => new Response('oops', { status: 500 }))
    const rows: Row[] = []
    expect(await runE2e(['--rounds', '1', '--min-paid', '0'], d, rows)).toBe(1)
    expect(rows[0]).toMatchObject({ red: true, result: 'red: api_unavailable', paid: null, rules: ['ok', 'ok', 'ok', 'ok', 'ok'] })
  })
})

describe('interrupt', () => {
  it('prints the rows finished so far and exits 1', () => {
    const lines: string[] = []
    const codes: number[] = []
    const rows: Row[] = [
      { id: 'r-2026-12-05T10:05Z', commit: '3', reveal: '4', rules: ['ok', 'ok', 'ok', 'ok', 'ok'], note: '-', paid: 1, result: 'green', red: false },
    ]
    interruptHandler(rows, (l) => lines.push(l), (c) => codes.push(c))()
    expect(lines).toEqual([renderTable(rows)])
    expect(lines[0]).toContain('| r-2026-12-05T10:05Z | 3 | 4 | ok | ok | ok | ok | ok | - | 1 | green |')
    expect(codes).toEqual([1])
  })
})
