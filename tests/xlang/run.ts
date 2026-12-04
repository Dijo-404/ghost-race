import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { canonicalize, commitmentOf } from '@ghost/protocol/hash'
import { generate, type Case } from './gen.js'

interface Vector {
  name: string
  plan: unknown
  salt: string
  canonical: string
  commitment: string
}

interface Negative {
  name: string
  plan: unknown
  salt: string
  claimedCommitment: string
}

interface Job {
  name: string
  group: 'vectors' | 'generated'
  plan: unknown
  salt: string
  floats: boolean
  canonical?: string
  commitment?: string
  claimed?: string
}

const here = fileURLToPath(new URL('.', import.meta.url))
const repo = resolve(here, '../..')
const doc = JSON.parse(readFileSync(resolve(repo, 'docs/test-vectors.json'), 'utf8')) as {
  vectors: Vector[]
  negative: Negative[]
}

const seedText = process.env.XLANG_SEED ?? '1'
const seed = Number(seedText)
if (!/^\d+$/.test(seedText) || !Number.isSafeInteger(seed) || seed > 0xffffffff) {
  console.error(`XLANG_SEED must be an integer from 0 to 4294967295, got ${seedText}`)
  process.exit(1)
}

// Python gets integer-valued numbers as N.0 on some cases so that its float path is exercised too.
function wire(value: unknown, floats: boolean): string {
  if (typeof value === 'number') return floats && Number.isInteger(value) ? `${value}.0` : JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map((v) => wire(v, floats)).join(',')}]`
  if (value !== null && typeof value === 'object') {
    const entries = Object.entries(value).map(([k, v]) => `${JSON.stringify(k)}:${wire(v, floats)}`)
    return `{${entries.join(',')}}`
  }
  return JSON.stringify(value)
}

async function tsSide(job: Job): Promise<string[]> {
  const plan = job.plan as Parameters<typeof canonicalize>[0]
  if (job.claimed !== undefined) {
    const got = await commitmentOf(plan, job.salt)
    return got === job.claimed ? [`mismatch ${job.name}: ts commitment equals claimed`] : []
  }
  const problems: string[] = []
  if (canonicalize(plan) !== job.canonical) problems.push(`mismatch ${job.name}: ts canonical`)
  if ((await commitmentOf(plan, job.salt)) !== job.commitment) problems.push(`mismatch ${job.name}: ts commitment`)
  return problems
}

const jobs: Job[] = [
  ...doc.vectors.map((v): Job => ({ name: v.name, group: 'vectors', plan: v.plan, salt: v.salt, floats: true, canonical: v.canonical, commitment: v.commitment })),
  ...doc.negative.map((n): Job => ({ name: n.name, group: 'vectors', plan: n.plan, salt: n.salt, floats: true, claimed: n.claimedCommitment })),
]

const generated: Case[] = generate(seed, 300)
const genJobs = await Promise.all(
  generated.map(async (c): Promise<Job> => {
    const plan = c.plan as Parameters<typeof canonicalize>[0]
    return {
      name: c.name,
      group: 'generated',
      plan: c.plan,
      salt: c.salt,
      floats: c.floats,
      canonical: canonicalize(plan),
      commitment: await commitmentOf(plan, c.salt),
    }
  }),
)
jobs.push(...genJobs)

const failures: string[] = []
for (const job of jobs) failures.push(...(await tsSide(job)))

const venvPython = resolve(repo, 'services/ghost/.venv/bin/python')
const python = process.env.XLANG_PYTHON ?? (existsSync(venvPython) ? venvPython : 'python3')
const payload = JSON.stringify({
  cases: jobs.map((j) => ({
    name: j.name,
    planJson: wire(j.plan, j.floats),
    salt: j.salt,
    canonical: j.canonical ?? null,
    commitment: j.commitment ?? null,
    claimed: j.claimed ?? null,
  })),
})
const child = spawnSync(python, ['-I', resolve(here, 'check.py')], {
  input: payload,
  encoding: 'utf8',
  env: process.env,
  maxBuffer: 16 * 1024 * 1024,
})

if (child.error || child.status === 2) {
  const reason = child.error ? child.error.message : child.stderr.trim()
  console.error(child.error ? `ghost.seal not available: ${reason}` : reason)
  process.exit(2)
}
for (const line of child.stdout.split('\n').filter((l) => l.startsWith('mismatch '))) failures.push(line)

const failedNames = new Set(failures.map((f) => /^mismatch (\S+):/.exec(f)?.[1] ?? ''))
const vectorCount = doc.vectors.length + doc.negative.length
const vectorOk = jobs.slice(0, vectorCount).filter((j) => !failedNames.has(j.name)).length
const genOk = genJobs.filter((j) => !failedNames.has(j.name)).length

for (const f of failures) console.log(f)
console.log(`seed: ${seed}`)
console.log(`vectors: ${vectorCount} ok: ${vectorOk}`)
console.log(`cases: ${genJobs.length} ok: ${genOk}`)
process.exit(failures.length > 0 || child.status !== 0 ? 1 : 0)
