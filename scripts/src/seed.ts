import { appendFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEcdsaAccount, type EcdsaAccount } from './accounts.js'
import { need, opt } from './env.js'
import { payerSigner, type Signer, type Terms } from '@ghost/pay'
import { EXPECTED_NETWORK, payPick, quotePick, type Choice } from './pay.js'
import { isRoundId } from './lib/e2e/round.js'

const LABEL = 'seeded test account (team list)'
const MAX_WITHOUT_FLAG = 50
const VALUE_FLAGS = ['--accounts', '--picks', '--fund-hbar', '--round']
const ENV_SEED = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env.seed')

export type SeedOpts = { accounts: number; picks: number; fund: number; round?: string; allowLarge: boolean }

export type SeedDeps = {
  fetch: typeof fetch
  createAccount: (opts: { payerId: string; payerKey: string; network: string; initialHbar: number }) => Promise<EcdsaAccount>
  pick: typeof payPick
  quote: typeof quotePick
  signFor: (account: EcdsaAccount) => Signer
  ready: (accountId: string) => Promise<void>
  envFile: string
  log: (line: string) => void
  rng: () => number
  now: () => number
}

type CurrentRound = { id: string; state: string; entryClosesAt: string }

async function currentRound(fetchFn: typeof fetch, apiUrl: string): Promise<CurrentRound> {
  const res = await fetchFn(`${apiUrl}/api/rounds/current`, { redirect: 'error' })
  if (!res.ok) throw new Error(`${apiUrl}/api/rounds/current returned ${res.status}`)
  const body = (await res.json()) as Partial<CurrentRound> | null
  if (typeof body?.id !== 'string' || !isRoundId(body.id) || typeof body.state !== 'string' || typeof body.entryClosesAt !== 'string') {
    throw new Error('current round has no valid id, state or entryClosesAt')
  }
  return { id: body.id, state: body.state, entryClosesAt: body.entryClosesAt }
}

// Without --round, picks go only into an open entry window; an explicit --round is the operator's call.
async function pickRound(deps: SeedDeps, apiUrl: string, round: string | undefined): Promise<string> {
  if (round !== undefined) return round
  const cur = await currentRound(deps.fetch, apiUrl)
  if (cur.state !== 'entry') {
    throw new Error(`round ${cur.id} is ${cur.state}, not in its entry window: wait for the next round, then run seed again`)
  }
  if (!(Date.parse(cur.entryClosesAt) > deps.now())) {
    throw new Error(`round ${cur.id} entry window closed at ${cur.entryClosesAt}: wait for the next round`)
  }
  return cur.id
}

function whole(flag: string, value: string, min: number): number {
  const n = Number(value)
  if (!/^\d+$/.test(value) || n < min) throw new Error(`${flag} must be an integer of at least ${min}, got "${value}"`)
  return n
}

export function parseSeedArgs(argv: string[]): SeedOpts {
  const opts: SeedOpts = { accounts: 5, picks: 3, fund: 10, allowLarge: false }
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i] as string
    if (flag === '--allow-large') {
      opts.allowLarge = true
      continue
    }
    if (!VALUE_FLAGS.includes(flag)) {
      throw new Error(`Unknown flag ${flag}. Allowed: --accounts, --picks, --fund-hbar, --round, --allow-large`)
    }
    const value = argv[++i]
    if (value === undefined) throw new Error(`${flag} needs a value`)
    if (flag === '--accounts') opts.accounts = whole(flag, value, 1)
    else if (flag === '--picks') opts.picks = whole(flag, value, 0)
    else if (flag === '--fund-hbar') {
      if (!/^\d+(\.\d+)?$/.test(value) || Number(value) <= 0) throw new Error(`--fund-hbar must be a positive number, got "${value}"`)
      opts.fund = Number(value)
    } else {
      if (!isRoundId(value)) throw new Error(`--round "${value}" is not a valid round id`)
      opts.round = value
    }
  }
  if (opts.picks > opts.accounts) throw new Error(`--picks ${opts.picks} is above --accounts ${opts.accounts}: each account picks at most once`)
  if (opts.accounts > MAX_WITHOUT_FLAG && !opts.allowLarge) {
    throw new Error(`--accounts ${opts.accounts} is above ${MAX_WITHOUT_FLAG}: pass --allow-large to create that many`)
  }
  return opts
}

// The facilitator reads the payer's key from the Mirror Node, so a brand-new account fails to settle until the node has indexed it.
export async function waitForAccount(opts: {
  fetch: typeof fetch
  mirrorUrl: string
  accountId: string
  sleep?: (ms: number) => Promise<void>
  attempts?: number
  intervalMs?: number
}): Promise<void> {
  if (!/^0\.0\.\d+$/.test(opts.accountId)) throw new Error(`not an account id: ${opts.accountId}`)
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)))
  const attempts = opts.attempts ?? 30
  const intervalMs = opts.intervalMs ?? 2000
  const url = `${opts.mirrorUrl.replace(/\/+$/, '')}/api/v1/accounts/${opts.accountId}`
  for (let i = 0; i < attempts; i++) {
    try {
      const res = await opts.fetch(url, { redirect: 'error' })
      if (res.status === 200) return
    } catch {
      // a Mirror hiccup is retried like a 404
    }
    await sleep(intervalMs)
  }
  throw new Error(`account ${opts.accountId} is not on the Mirror Node after ${Math.round((attempts * intervalMs) / 1000)} s`)
}

// Each seeded account pays its own picks, so the payer key only funds new accounts.
export const defaultSignFor = (account: EcdsaAccount): Signer => payerSigner({ payer: account.accountId, key: account.privateKey })

const defaults = (envFile: string): SeedDeps => ({
  fetch: globalThis.fetch,
  createAccount: (opts) => createEcdsaAccount(opts),
  pick: payPick,
  quote: quotePick,
  signFor: defaultSignFor,
  ready: (accountId) =>
    waitForAccount({ fetch: globalThis.fetch, mirrorUrl: opt('MIRROR_NODE_URL', 'https://testnet.mirrornode.hedera.com'), accountId }),
  envFile,
  log: (line) => console.log(line),
  rng: Math.random,
  now: Date.now,
})

export async function runSeed(argv: string[], over: Partial<SeedDeps> = {}): Promise<void> {
  const deps = { ...defaults(ENV_SEED), ...over }
  const opts = parseSeedArgs(argv)
  const network = opt('HEDERA_NETWORK', 'testnet')
  if (network !== 'testnet') throw new Error(`seed refuses HEDERA_NETWORK=${network}: it only runs on testnet`)

  const payer = { id: need('PAYER_ACCOUNT_ID'), key: need('PAYER_PRIVATE_KEY') }
  const ghost = need('GHOST_ACCOUNT_ID')
  const apiUrl = opt('API_URL', 'http://localhost:8003')
  let terms: Terms | undefined
  if (opts.picks > 0) {
    // Checked before any account exists: a funded account that cannot pick wastes testnet HBAR.
    const entry = need('ENTRY_FEE_TINYBAR')
    terms = { ghost, network: EXPECTED_NETWORK, maxTinybar: entry }
    if (opts.fund * 1e8 < Number(entry)) {
      throw new Error(`--fund-hbar ${opts.fund} is below the entry fee ${entry} tinybar: a seeded account could not pay`)
    }
    const quoted = await pickRound(deps, apiUrl, opts.round)
    await deps.quote({ apiUrl, fetch: deps.fetch, roundId: quoted, choice: 'UP', player: payer.id, terms })
  }

  const existing = opt('TEAM_ACCOUNTS', '')
  writeFileSync(deps.envFile, `# ${LABEL}: throwaway testnet keys, never commit\n`, { flag: 'wx', mode: 0o600 })

  const accounts: EcdsaAccount[] = []
  for (let i = 1; i <= opts.accounts; i++) {
    const account = await deps.createAccount({ payerId: payer.id, payerKey: payer.key, network, initialHbar: opts.fund })
    accounts.push(account)
    appendFileSync(
      deps.envFile,
      `SEED_ACCOUNT_${i}_ID=${account.accountId}\nSEED_ACCOUNT_${i}_PRIVATE_KEY=${account.privateKey}\n`,
    )
    deps.log(`# ${LABEL}: created ${account.accountId} funded ${opts.fund} HBAR`)
  }

  const team = [existing, ...accounts.map((a) => a.accountId)].filter((s) => s !== '').join(',')
  appendFileSync(deps.envFile, `TEAM_ACCOUNTS=${team}\n`)

  const picked = accounts.slice(0, opts.picks)
  const roundId = picked.length > 0 ? await pickRound(deps, apiUrl, opts.round) : '-'
  let failed = 0
  for (const account of picked) {
    const choice: Choice = deps.rng() < 0.5 ? 'UP' : 'DOWN'
    try {
      await deps.ready(account.accountId)
      const pick = await deps.pick({
        apiUrl,
        fetch: deps.fetch,
        roundId,
        choice,
        player: account.accountId,
        signPayment: deps.signFor(account),
        terms,
      })
      deps.log(`# ${LABEL}: pick ${pick.id} ${choice} by ${account.accountId} paymentTx ${pick.paymentTx}`)
    } catch (err) {
      failed++
      deps.log(`# ${LABEL}: pick ${choice} by ${account.accountId} failed: ${(err as Error).message}`)
    }
  }

  deps.log(`TEAM_ACCOUNTS=${team}`)
  deps.log(`# ${LABEL}: ${accounts.length} accounts, ${picked.length - failed} of ${picked.length} picks in round ${roundId}`)
  deps.log(`# ${LABEL}: keys written to ${deps.envFile}. Restart the services so they read TEAM_ACCOUNTS.`)
  if (failed > 0) throw new Error(`${failed} of ${picked.length} seeded picks failed`)
}

export default async function (argv: string[]): Promise<void> {
  await runSeed(argv)
}
