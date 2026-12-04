import { appendFileSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createEcdsaAccount, type EcdsaAccount } from './accounts.js'
import { need, opt } from './env.js'
import { payPick, type Choice, type Signer } from './pay.js'
import { currentId } from './lib/e2e/api.js'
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
  signFor: (ghost: string, account: EcdsaAccount) => Signer
  envFile: string
  log: (line: string) => void
  rng: () => number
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

const defaults = (envFile: string): SeedDeps => ({
  fetch: globalThis.fetch,
  createAccount: (opts) => createEcdsaAccount(opts),
  pick: payPick,
  signFor: (ghost) => async (req) => {
    if (req.payTo !== ghost) throw new Error(`refusing to pay ${req.payTo}: not GHOST_ACCOUNT_ID`)
    throw new Error('x402 signing is not wired yet: needs the payment header and requirement fields from #31')
  },
  envFile,
  log: (line) => console.log(line),
  rng: Math.random,
})

export async function runSeed(argv: string[], over: Partial<SeedDeps> = {}): Promise<void> {
  const deps = { ...defaults(ENV_SEED), ...over }
  const opts = parseSeedArgs(argv)
  const network = opt('HEDERA_NETWORK', 'testnet')
  if (network !== 'testnet') throw new Error(`seed refuses HEDERA_NETWORK=${network}: it only runs on testnet`)

  const payer = { id: need('PAYER_ACCOUNT_ID'), key: need('PAYER_PRIVATE_KEY') }
  const ghost = need('GHOST_ACCOUNT_ID')
  const apiUrl = opt('API_URL', 'http://localhost:8003')
  const roundId = opts.round ?? (await currentId(deps.fetch, apiUrl))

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
  let failed = 0
  for (const account of picked) {
    const choice: Choice = deps.rng() < 0.5 ? 'UP' : 'DOWN'
    try {
      const pick = await deps.pick({
        apiUrl,
        fetch: deps.fetch,
        roundId,
        choice,
        player: account.accountId,
        signPayment: deps.signFor(ghost, account),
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
