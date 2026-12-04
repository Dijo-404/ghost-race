/* global Buffer, URL, process */
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const vectors = JSON.parse(readFileSync(new URL('../../../docs/test-vectors.json', import.meta.url), 'utf8'))
const vec = (name) => {
  const v = vectors.vectors.find((x) => x.name === name)
  if (!v) throw new Error(`missing test vector ${name}`)
  return v
}
const neg = (name) => {
  const v = vectors.negative.find((x) => x.name === name)
  if (!v) throw new Error(`missing negative vector ${name}`)
  return v
}

const sortKeys = (v) =>
  Array.isArray(v)
    ? v.map(sortKeys)
    : v && typeof v === 'object'
      ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]))
      : v
const canon = (v) => JSON.stringify(sortKeys(v))
const pretty = (v) => `${JSON.stringify(sortKeys(v), null, 2)}\n`
const commitOf = (plan, salt) => createHash('sha256').update(`${canon(plan)}|${salt}`).digest('hex')
const at = (iso, nanos = 0) => `${Date.parse(iso) / 1000}.${String(nanos).padStart(9, '0')}`
const flipLast = (s) => s.slice(0, -1) + (s.at(-1) === '0' ? '1' : '0')

const TOPIC_COMMITS = '0.0.A'
const TOPIC_ROUNDS = '0.0.B'
const GHOST = 'moth.example.eth'
const GHOST_ACCT = '0.0.1001'
const OPERATOR_ACCT = '0.0.1002'
const PLAYER = '0.0.123456'
const AMOUNT_IN = '1000000000000000000'

const RACE_ID = 'r-2026-12-05T10:05Z'
const RACE_OPEN = '2026-12-05T10:05:00Z'
const RACE_CLOSE = '2026-12-05T10:10:00Z'
const RACE_PLAN = vec('race-down').plan
const RACE_SALT = vec('race-down').salt
const RACE_COMMITMENT = commitOf(RACE_PLAN, RACE_SALT)
if (RACE_COMMITMENT !== vec('race-down').commitment) throw new Error('race-down commitment mismatch')

const FORT_ID = 'f-1a2b3c4d'
const FORT_OPEN = '2026-12-05T06:30:00Z'
const FORT_CLOSE = '2026-12-06T06:30:00Z'
const FORT_PLAN = vec('fortune-unicode').plan
const FORT_SALT = vec('fortune-unicode').salt
const FORT_COMMITMENT = commitOf(FORT_PLAN, FORT_SALT)
if (FORT_COMMITMENT !== vec('fortune-unicode').commitment) throw new Error('fortune-unicode commitment mismatch')

function race({
  plan = RACE_PLAN,
  salt = RACE_SALT,
  commitAt = '2026-12-05T10:04:00Z',
  revealAt = '2026-12-05T10:10:10Z',
  dupCommit = false,
  noReveal = false,
  closeOut = '3408454940',
} = {}) {
  const commit = {
    v: 1,
    type: 'commit',
    game: 'race',
    id: RACE_ID,
    ghost: GHOST,
    commitment: RACE_COMMITMENT,
    opensAt: RACE_OPEN,
    closesAt: RACE_CLOSE,
  }
  const commits = [{ ts: at(commitAt), payer: GHOST_ACCT, body: commit }]
  if (dupCommit) commits.push({ ts: at('2026-12-05T10:04:30Z'), payer: GHOST_ACCT, body: commit })
  if (!noReveal) {
    commits.push({
      ts: at(revealAt),
      payer: GHOST_ACCT,
      body: { v: 1, type: 'reveal', id: RACE_ID, plan, salt, swapTx: null, swapError: 'fixture_no_swap' },
    })
  }
  const rounds = [
    {
      ts: at('2026-12-05T10:05:02Z'),
      payer: OPERATOR_ACCT,
      body: {
        v: 1,
        type: 'quote',
        id: RACE_ID,
        phase: 'open',
        chainId: 1,
        tokenIn: 'WETH',
        tokenOut: 'USDC',
        amountIn: AMOUNT_IN,
        amountOut: '3412550000',
        quoteId: 'fixture-race-open',
        requestedAt: RACE_OPEN,
      },
    },
    {
      ts: at('2026-12-05T10:06:00Z'),
      payer: PLAYER,
      body: {
        v: 1,
        type: 'pick',
        id: RACE_ID,
        player: PLAYER,
        choice: 'UP',
        paymentTx: `${PLAYER}@${at('2026-12-05T10:06:00Z')}`,
      },
    },
    {
      ts: at('2026-12-05T10:10:02Z'),
      payer: OPERATOR_ACCT,
      body: {
        v: 1,
        type: 'quote',
        id: RACE_ID,
        phase: 'close',
        chainId: 1,
        tokenIn: 'WETH',
        tokenOut: 'USDC',
        amountIn: AMOUNT_IN,
        amountOut: closeOut,
        quoteId: 'fixture-race-close',
        requestedAt: RACE_CLOSE,
      },
    },
    {
      ts: at('2026-12-05T10:10:30Z'),
      payer: OPERATOR_ACCT,
      body: {
        v: 1,
        type: 'result',
        id: RACE_ID,
        status: 'ok',
        moveBps: -12,
        flat: false,
        ghostDir: 'DOWN',
        ghostCorrect: true,
        brier: 0.1444,
      },
    },
  ]
  return { commits, rounds }
}

function fortune({
  salt = FORT_SALT,
  commitAt = '2026-12-05T06:30:05Z',
  revealAt = '2026-12-06T06:30:10Z',
  noReveal = false,
  closeOut = '3380120000',
} = {}) {
  const commits = [
    {
      ts: at(commitAt),
      payer: GHOST_ACCT,
      body: {
        v: 1,
        type: 'commit',
        game: 'fortune',
        id: FORT_ID,
        ghost: GHOST,
        commitment: FORT_COMMITMENT,
        opensAt: FORT_OPEN,
        closesAt: FORT_CLOSE,
      },
    },
  ]
  if (!noReveal) {
    commits.push({
      ts: at(revealAt),
      payer: GHOST_ACCT,
      body: { v: 1, type: 'reveal', game: 'fortune', id: FORT_ID, plan: FORT_PLAN, salt },
    })
  }
  const rounds = [
    {
      ts: at('2026-12-06T06:30:02Z'),
      payer: OPERATOR_ACCT,
      body: {
        v: 1,
        type: 'quote',
        id: FORT_ID,
        phase: 'close',
        chainId: 1,
        tokenIn: 'WETH',
        tokenOut: 'USDC',
        amountIn: AMOUNT_IN,
        amountOut: closeOut,
        quoteId: 'fixture-fortune-close',
        requestedAt: FORT_CLOSE,
      },
    },
    {
      ts: at('2026-12-06T06:30:30Z'),
      payer: OPERATOR_ACCT,
      body: { v: 1, type: 'result', id: FORT_ID, status: 'ok', hit: true, price: '3380.12' },
    },
  ]
  return { commits, rounds }
}

const ok = { ok: true, failRule: null, reason: null }
const fail = (failRule, reason) => ({ ok: false, failRule, reason })

const SCENARIOS = {
  valid: { game: 'race', items: race(), expect: ok },
  'salt-changed': { game: 'race', items: race({ salt: flipLast(RACE_SALT) }), expect: fail(3, 'commitment_mismatch') },
  'plan-changed': {
    game: 'race',
    items: race({ plan: neg('plan-dir-changed').plan }),
    expect: fail(3, 'commitment_mismatch'),
  },
  'two-commits': { game: 'race', items: race({ dupCommit: true }), expect: fail(1, 'duplicate_commit') },
  'commit-after-open': {
    game: 'race',
    items: race({ commitAt: '2026-12-05T10:05:30Z' }),
    expect: fail(2, 'commit_after_open'),
  },
  'missing-reveal': { game: 'race', items: race({ noReveal: true }), expect: fail(4, 'reveal_missing') },
  'reveal-before-close': {
    game: 'race',
    items: race({ revealAt: '2026-12-05T10:09:59Z' }),
    expect: fail(4, 'reveal_before_close'),
  },
  'quote-edited': { game: 'race', items: race({ closeOut: '3406000000' }), expect: fail(5, 'quote_mismatch') },
  'fortune-valid': { game: 'fortune', items: fortune(), expect: ok },
  'fortune-salt-changed': {
    game: 'fortune',
    items: fortune({ salt: flipLast(FORT_SALT) }),
    expect: fail(3, 'commitment_mismatch'),
  },
  'fortune-commit-late': {
    game: 'fortune',
    items: fortune({ commitAt: FORT_CLOSE }),
    expect: fail(2, 'commit_after_close'),
  },
  'fortune-reveal-missing': {
    game: 'fortune',
    items: fortune({ noReveal: true }),
    expect: fail(4, 'reveal_missing'),
  },
  'fortune-price-edited': {
    game: 'fortune',
    items: fortune({ closeOut: '3420000000' }),
    expect: fail(5, 'quote_mismatch'),
  },
}

function mirror(topic, items) {
  let running = Buffer.alloc(48)
  return items.map((it, i) => {
    const bytes = Buffer.from(canon(it.body), 'utf8')
    const msgHash = createHash('sha384').update(bytes).digest()
    running = createHash('sha384').update(running).update(msgHash).update(it.ts).digest()
    return {
      consensus_timestamp: it.ts,
      message: bytes.toString('base64'),
      payer_account_id: it.payer,
      running_hash: running.toString('base64'),
      running_hash_version: 3,
      sequence_number: i + 1,
      topic_id: topic,
    }
  })
}

export function build() {
  const out = {}
  const manifest = {}
  for (const [name, { game, items, expect }] of Object.entries(SCENARIOS)) {
    const file = `${name}.json`
    out[file] = pretty({
      commits: { messages: mirror(TOPIC_COMMITS, items.commits) },
      rounds: { messages: mirror(TOPIC_ROUNDS, items.rounds) },
    })
    manifest[name] = { file, game, expect }
  }
  out['manifest.json'] = pretty(manifest)
  return out
}

if (process.argv[1]?.endsWith('build.mjs')) {
  for (const [name, content] of Object.entries(build())) {
    writeFileSync(new URL(name, import.meta.url), content)
  }
}
