import { createHash } from 'node:crypto'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { build } from '../fixtures/build.mjs'
import { parseMessage } from '../src/messages.js'

const fixtures = new URL('../fixtures/', import.meta.url)
const vectors = JSON.parse(readFileSync(new URL('../../../docs/test-vectors.json', import.meta.url), 'utf8')) as {
  vectors: { name: string; plan: unknown; salt: string; commitment: string }[]
}
const vector = (name: string) => {
  const v = vectors.vectors.find((x) => x.name === name)
  if (!v) throw new Error(`missing vector ${name}`)
  return v
}

interface Mirror {
  consensus_timestamp: string
  message: string
  payer_account_id: string
  running_hash: string
  running_hash_version: number
  sequence_number: number
  topic_id: string
}
interface Item {
  seq: number
  ts: string
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: Record<string, any>
}
interface View {
  commits: Item[]
  rounds: Item[]
}
interface Manifest {
  [name: string]: {
    file: string
    game: 'race' | 'fortune'
    expect: { ok: boolean; failRule: number | null; reason: string | null }
  }
}

const readRaw = (file: string) => readFileSync(new URL(file, fixtures), 'utf8')
const manifest = JSON.parse(readRaw('manifest.json')) as Manifest

const decodeTopic = (msgs: Mirror[]): Item[] =>
  msgs.map((m) => ({
    seq: m.sequence_number,
    ts: m.consensus_timestamp,
    body: JSON.parse(Buffer.from(m.message, 'base64').toString('utf8')),
  }))

const load = (name: string): View => {
  const raw = JSON.parse(readRaw(manifest[name]?.file ?? `${name}.json`)) as {
    commits: { messages: Mirror[] }
    rounds: { messages: Mirror[] }
  }
  return { commits: decodeTopic(raw.commits.messages), rounds: decodeTopic(raw.rounds.messages) }
}

const jcs = (v: unknown) =>
  JSON.stringify(v, (_, x) =>
    x && typeof x === 'object' && !Array.isArray(x)
      ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, (x as Record<string, unknown>)[k]]))
      : x,
  )
const hashOf = (plan: unknown, salt: string) => createHash('sha256').update(`${jcs(plan)}|${salt}`).digest('hex')
const secs = (ts: string) => Number(ts)
const isoSecs = (iso: string) => Date.parse(iso) / 1000

const flatten = (v: unknown, path = '', out: Record<string, string> = {}) => {
  if (v && typeof v === 'object') {
    for (const k of Object.keys(v)) flatten((v as Record<string, unknown>)[k], `${path}.${k}`, out)
  } else out[path] = JSON.stringify(v)
  return out
}
const diffPaths = (a: unknown, b: unknown) => {
  const fa = flatten(a)
  const fb = flatten(b)
  const keys = new Set([...Object.keys(fa), ...Object.keys(fb)])
  return [...keys].filter((k) => fa[k] !== fb[k]).sort()
}

const names = Object.keys(manifest)
const raceNames = names.filter((n) => manifest[n]?.game === 'race')
const fortuneNames = names.filter((n) => manifest[n]?.game === 'fortune')

describe('fixture set', () => {
  it('build() is deterministic and matches the committed files', () => {
    const built = build()
    expect(build()).toEqual(built)
    for (const [name, content] of Object.entries(built)) expect(readRaw(name), name).toBe(content)
    expect(readdirSync(fixtures).filter((f) => f.endsWith('.json')).sort()).toEqual(Object.keys(built).sort())
  })

  it('manifest lists 13 scenarios: 8 race and 5 fortune', () => {
    expect(names).toHaveLength(13)
    expect(raceNames).toHaveLength(8)
    expect(fortuneNames).toHaveLength(5)
  })

  it('every manifest file exists', () => {
    for (const n of names) expect(existsSync(new URL(manifest[n]!.file, fixtures)), n).toBe(true)
  })

  it('every message is canonical base64 JSON with v 1 and at most 1024 bytes', () => {
    for (const n of names) {
      const raw = JSON.parse(readRaw(manifest[n]!.file)) as Record<string, { messages: Mirror[] }>
      for (const topic of ['commits', 'rounds']) {
        for (const m of raw[topic]!.messages) {
          const bytes = Buffer.from(m.message, 'base64')
          expect(bytes.toString('base64'), n).toBe(m.message)
          expect(bytes.length, n).toBeLessThanOrEqual(1024)
          expect(JSON.parse(bytes.toString('utf8')).v, n).toBe(1)
          expect(parseMessage(new Uint8Array(bytes)).ok, n).toBe(true)
        }
      }
    }
  })
})

describe('valid race', () => {
  const v = load('valid')
  const [commit, reveal] = v.commits as [Item, Item]

  it('commits before opensAt and reveals after closesAt', () => {
    expect(commit.body.type).toBe('commit')
    expect(secs(commit.ts)).toBeLessThan(isoSecs(commit.body.opensAt))
    expect(reveal.body.type).toBe('reveal')
    expect(secs(reveal.ts)).toBeGreaterThan(isoSecs(commit.body.closesAt))
  })

  it('commitment is sha256(JCS(plan) | salt) and matches the race-down vector', () => {
    expect(hashOf(reveal.body.plan, reveal.body.salt)).toBe(commit.body.commitment)
    expect(commit.body.commitment).toBe(vector('race-down').commitment)
    expect(reveal.body.salt).toBe(vector('race-down').salt)
  })
})

describe('valid fortune', () => {
  const v = load('fortune-valid')
  const [commit, reveal] = v.commits as [Item, Item]

  it('commits before closesAt and reveals after closesAt', () => {
    expect(commit.body.type).toBe('commit')
    expect(secs(commit.ts)).toBeLessThan(isoSecs(commit.body.closesAt))
    expect(secs(reveal.ts)).toBeGreaterThan(isoSecs(commit.body.closesAt))
  })

  it('commitment matches the fortune-unicode vector', () => {
    expect(hashOf(reveal.body.plan, reveal.body.salt)).toBe(commit.body.commitment)
    expect(reveal.body.plan).toEqual(vector('fortune-unicode').plan)
    expect(reveal.body.salt).toBe(vector('fortune-unicode').salt)
  })
})

describe('tampered rounds differ from their valid base only in the stated way', () => {
  const race = load('valid')
  const fortune = load('fortune-valid')
  const cases: [string, View, string[]][] = [
    ['salt-changed', race, ['.commits.1.body.salt']],
    ['plan-changed', race, ['.commits.1.body.plan.dir']],
    ['quote-edited', race, ['.rounds.2.body.amountOut']],
    ['commit-after-open', race, ['.commits.0.ts']],
    ['reveal-before-close', race, ['.commits.1.ts']],
    ['fortune-salt-changed', fortune, ['.commits.1.body.salt']],
    ['fortune-commit-late', fortune, ['.commits.0.ts']],
    ['fortune-price-edited', fortune, ['.rounds.0.body.amountOut']],
  ]
  it.each(cases)('%s', (name, base, expected) => {
    expect(diffPaths(base, load(name))).toEqual(expected)
  })

  it('salt tampers change exactly one character and break the commitment', () => {
    for (const [name, base] of [
      ['salt-changed', race],
      ['fortune-salt-changed', fortune],
    ] as const) {
      const t = load(name)
      const [a, b] = [base.commits[1]!.body.salt as string, t.commits[1]!.body.salt as string]
      expect([...a].filter((c, i) => c !== b[i]).length).toBe(1)
      expect(hashOf(t.commits[1]!.body.plan, b)).not.toBe(t.commits[0]!.body.commitment)
    }
  })

  it('plan tamper breaks the commitment', () => {
    const t = load('plan-changed')
    expect(hashOf(t.commits[1]!.body.plan, t.commits[1]!.body.salt)).not.toBe(t.commits[0]!.body.commitment)
  })

  it('quote tamper flips the recomputed move away from the shown result', () => {
    const t = load('quote-edited')
    const [open, , close] = t.rounds as [Item, Item, Item, Item]
    const move = Math.round(
      ((Number(close.body.amountOut) - Number(open.body.amountOut)) / Number(open.body.amountOut)) * 10000,
    )
    expect(move).not.toBe(t.rounds[3]!.body.moveBps)
  })

  it('fortune price tamper flips the recomputed hit away from the shown result', () => {
    const t = load('fortune-price-edited')
    const price = Number(t.rounds[0]!.body.amountOut) / 1e6
    expect(price < 3400).toBe(false)
    expect(t.rounds[1]!.body.hit).toBe(true)
  })
})

describe('tampered commits and reveals', () => {
  it.each([
    ['missing-reveal', 'race'],
    ['fortune-reveal-missing', 'fortune'],
  ] as const)('%s has no reveal and nothing else changed', (name, game) => {
    const base = load(game === 'race' ? 'valid' : 'fortune-valid')
    const t = load(name)
    expect(t.commits).toEqual([base.commits[0]])
    expect(t.rounds).toEqual(base.rounds)
  })

  it('two-commits has a second identical commit and nothing else changed', () => {
    const base = load('valid')
    const t = load('two-commits')
    const commits = t.commits.filter((i) => i.body.type === 'commit')
    expect(commits).toHaveLength(2)
    expect(commits[1]!.body).toEqual(base.commits[0]!.body)
    expect(t.commits.filter((i) => i.body.type === 'reveal').map((i) => i.body)).toEqual(
      base.commits.slice(1).map((i) => i.body),
    )
    expect(t.rounds).toEqual(base.rounds)
  })
})

describe('manifest rules', () => {
  it('each scenario states a rule number and reason, or ok', () => {
    for (const n of names) {
      const e = manifest[n]!.expect
      if (e.ok) expect(e).toEqual({ ok: true, failRule: null, reason: null })
      else {
        expect(e.failRule).toBeGreaterThanOrEqual(1)
        expect(e.failRule).toBeLessThanOrEqual(5)
        expect(e.reason).toBeTypeOf('string')
      }
    }
  })

  it('reveal_missing scenarios are the two missing-reveal cases', () => {
    expect(names.filter((n) => manifest[n]!.expect.reason === 'reveal_missing').sort()).toEqual([
      'fortune-reveal-missing',
      'missing-reveal',
    ])
  })
})
