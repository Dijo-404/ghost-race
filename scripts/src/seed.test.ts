import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrivateKey, Transaction, TransferTransaction } from '@hashgraph/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { EcdsaAccount } from './accounts.js'
import { payPick, quotePick } from './pay.js'
import { defaultSignFor, parseSeedArgs, runSeed, waitForAccount, type SeedDeps } from './seed.js'

const ROUND = 'r-2026-12-05T10:05Z'
const GHOST = '0.0.900'
const FEE = '100000000'
const QUOTE = {
  x402Version: 2,
  error: 'payment required',
  resource: { url: 'http://api.test/api/rounds/r/pick' },
  accepts: [{ scheme: 'exact', network: 'hedera:testnet', asset: '0.0.0', payTo: GHOST, amount: FEE, maxTimeoutSeconds: 60, extra: { feePayer: '0.0.7162784' } }],
}

let dir: string
let envFile: string

function fakeCreate() {
  let n = 0
  const calls: { initialHbar: number; payerId: string }[] = []
  const createAccount: SeedDeps['createAccount'] = async (opts) => {
    calls.push({ initialHbar: opts.initialHbar, payerId: opts.payerId })
    n++
    return { accountId: `0.0.${1000 + n}`, privateKey: `302e-${n}`, evmAddress: `0x${n}` } as EcdsaAccount
  }
  return { createAccount, calls }
}

const OPEN_AT = Date.parse('2026-12-05T10:05:30Z')

// One state per GET /api/rounds/current call, the last one repeats. A POST to the pick route gets the 402 quote.
function fakeFetch(states: string[] = ['entry'], seen: string[] = [], quote: unknown = QUOTE): typeof fetch {
  let call = 0
  return (async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') return new Response(JSON.stringify(quote), { status: 402 })
    seen.push(url)
    const state = states[Math.min(call++, states.length - 1)]
    const body = { id: ROUND, state, entryClosesAt: '2026-12-05T10:06:00Z' }
    return new Response(JSON.stringify(body), { status: 200 })
  }) as typeof fetch
}

function deps(over: Partial<SeedDeps> = {}) {
  const logs: string[] = []
  const create = fakeCreate()
  const picks: { player: string; choice: string }[] = []
  const pick: SeedDeps['pick'] = async (d) => {
    picks.push({ player: d.player, choice: d.choice })
    return { id: ROUND, player: d.player, choice: d.choice, paymentTx: `${d.player}@1.000000000` }
  }
  const all: SeedDeps = {
    fetch: fakeFetch(),
    createAccount: create.createAccount,
    pick,
    quote: quotePick,
    signFor: () => async () => 'hdr',
    ready: async () => {},
    envFile,
    log: (line) => logs.push(line),
    rng: () => 0.9,
    now: () => OPEN_AT,
    ...over,
  }
  return { d: all, logs, create, picks }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'seed-'))
  envFile = join(dir, '.env.seed')
  vi.stubEnv('HEDERA_NETWORK', 'testnet')
  vi.stubEnv('PAYER_ACCOUNT_ID', '0.0.123456')
  vi.stubEnv('PAYER_PRIVATE_KEY', 'payer-key')
  vi.stubEnv('GHOST_ACCOUNT_ID', GHOST)
  vi.stubEnv('API_URL', 'http://api.test')
  vi.stubEnv('TEAM_ACCOUNTS', '0.0.111,0.0.222')
  vi.stubEnv('ENTRY_FEE_TINYBAR', '100000000')
})

afterEach(() => {
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})

describe('parseSeedArgs', () => {
  it('uses the defaults N=5, M=3, X=10', () => {
    expect(parseSeedArgs([])).toEqual({ accounts: 5, picks: 3, fund: 10, allowLarge: false })
  })

  it('rejects picks above accounts', () => {
    expect(() => parseSeedArgs(['--accounts', '2', '--picks', '3'])).toThrow('above --accounts 2')
  })

  it('refuses more than 50 accounts without --allow-large', () => {
    expect(() => parseSeedArgs(['--accounts', '51'])).toThrow('pass --allow-large')
    expect(parseSeedArgs(['--accounts', '51', '--allow-large']).accounts).toBe(51)
  })

  it('rejects an unknown flag and a malformed round id', () => {
    expect(() => parseSeedArgs(['--mainnet'])).toThrow('Unknown flag --mainnet')
    expect(() => parseSeedArgs(['--round', 'bad id'])).toThrow('not a valid round id')
  })
})

describe('runSeed', () => {
  it('creates N accounts, funds each with X HBAR and appends every new ID to TEAM_ACCOUNTS', async () => {
    const { d, logs, create } = deps()
    await runSeed(['--accounts', '3', '--picks', '0', '--fund-hbar', '7'], d)
    expect(create.calls).toEqual([
      { initialHbar: 7, payerId: '0.0.123456' },
      { initialHbar: 7, payerId: '0.0.123456' },
      { initialHbar: 7, payerId: '0.0.123456' },
    ])
    const team = 'TEAM_ACCOUNTS=0.0.111,0.0.222,0.0.1001,0.0.1002,0.0.1003'
    expect(logs).toContain(team)
    expect(readFileSync(envFile, 'utf8')).toContain(`${team}\n`)
    expect(logs.join('\n')).toContain('3 accounts')
  })

  it('labels every seeded account line and never prints private keys', async () => {
    const { d, logs } = deps()
    await runSeed(['--accounts', '2', '--picks', '1'], d)
    const seededLines = logs.filter((line) => line.startsWith('# ') && line.includes('0.0.100'))
    expect(seededLines.length).toBeGreaterThan(0)
    for (const line of seededLines) expect(line).toContain('seeded test account (team list)')
    expect(logs.join('\n')).not.toContain('302e-')
  })

  it('never has an account pick twice in one round', async () => {
    const { d, picks } = deps()
    await runSeed(['--accounts', '5', '--picks', '3'], d)
    const players = picks.map((p) => p.player)
    expect(players).toHaveLength(3)
    expect(new Set(players).size).toBe(3)
  })

  it('takes the round from GET /api/rounds/current unless --round is given', async () => {
    const seen: string[] = []
    const { d, picks } = deps({ fetch: fakeFetch(['entry'], seen) })
    await runSeed(['--accounts', '1', '--picks', '1'], d)
    expect(seen).toEqual(['http://api.test/api/rounds/current', 'http://api.test/api/rounds/current'])
    expect(picks).toHaveLength(1)
  })

  it('does not ask the API for the round when --round is given', async () => {
    const seen: string[] = []
    const { d, picks } = deps({ fetch: fakeFetch(['racing'], seen) })
    await runSeed(['--accounts', '1', '--picks', '1', '--round', ROUND], d)
    expect(seen).toEqual([])
    expect(picks).toHaveLength(1)
  })

  it('refuses before creating any account when the current round is not in its entry window', async () => {
    const { d, create, picks } = deps({ fetch: fakeFetch(['racing']) })
    await expect(runSeed(['--accounts', '2', '--picks', '1'], d)).rejects.toThrow('is racing, not in its entry window')
    expect(create.calls).toHaveLength(0)
    expect(picks).toHaveLength(0)
    expect(existsSync(envFile)).toBe(false)
  })

  it('refuses before creating any account when the entry window has already closed', async () => {
    const { d, create } = deps({ now: () => Date.parse('2026-12-05T10:06:01Z') })
    await expect(runSeed(['--accounts', '2', '--picks', '1'], d)).rejects.toThrow('entry window closed at 2026-12-05T10:06:00Z')
    expect(create.calls).toHaveLength(0)
  })

  it('makes no pick when the round closes while the accounts are being created', async () => {
    const { d, create, picks } = deps({ fetch: fakeFetch(['entry', 'racing']) })
    await expect(runSeed(['--accounts', '2', '--picks', '2'], d)).rejects.toThrow('is racing, not in its entry window')
    expect(create.calls).toHaveLength(2)
    expect(picks).toHaveLength(0)
    expect(readFileSync(envFile, 'utf8')).toContain('TEAM_ACCOUNTS=0.0.111,0.0.222,0.0.1001,0.0.1002')
  })

  it('refuses mainnet and creates no accounts', async () => {
    vi.stubEnv('HEDERA_NETWORK', 'mainnet')
    const { d, create } = deps()
    await expect(runSeed(['--accounts', '2', '--picks', '0'], d)).rejects.toThrow('only runs on testnet')
    expect(create.calls).toHaveLength(0)
  })

  it('refuses an existing .env.seed before creating any account', async () => {
    writeFileSync(envFile, 'SEED_ACCOUNT_1_PRIVATE_KEY=keep-me\n')
    const { d, create } = deps()
    await expect(runSeed(['--accounts', '2', '--picks', '0'], d)).rejects.toThrow('EEXIST')
    expect(create.calls).toHaveLength(0)
    expect(readFileSync(envFile, 'utf8')).toBe('SEED_ACCOUNT_1_PRIVATE_KEY=keep-me\n')
  })

  it('keeps the keys and the team line when a pick fails, then exits with an error', async () => {
    const pick: SeedDeps['pick'] = async () => {
      throw new Error('paid pick failed: HTTP 409 ENTRY_CLOSED: The entry window closed.')
    }
    const { d, logs } = deps({ pick })
    await expect(runSeed(['--accounts', '2', '--picks', '2'], d)).rejects.toThrow('2 of 2 seeded picks failed')
    const file = readFileSync(envFile, 'utf8')
    expect(file).toContain('SEED_ACCOUNT_1_ID=0.0.1001')
    expect(file).toContain('TEAM_ACCOUNTS=0.0.111,0.0.222,0.0.1001,0.0.1002')
    expect(logs.join('\n')).toContain('ENTRY_CLOSED')
  })


  it('refuses before creating any account when the fund cannot pay the entry fee', async () => {
    const { d, create } = deps()
    await expect(runSeed(['--accounts', '2', '--picks', '1', '--fund-hbar', '0.5'], d)).rejects.toThrow('below the entry fee')
    expect(create.calls).toHaveLength(0)
    expect(existsSync(envFile)).toBe(false)
  })

  it.each([
    ['the API answers 200 because X402_ENABLED is false', async () => new Response('{}', { status: 200 }), 'expected 402 before payment, got HTTP 200'],
    ['the facilitator is down and the API answers 503', async () => new Response('{}', { status: 503 }), 'expected 402 before payment, got HTTP 503'],
  ])('refuses before creating any account when %s', async (_label, answer, message) => {
    const get = fakeFetch()
    const fetch: typeof globalThis.fetch = async (url, init) => (init?.method === 'POST' ? answer() : get(url, init))
    const { d, create, picks } = deps({ fetch })
    await expect(runSeed(['--accounts', '2', '--picks', '1'], d)).rejects.toThrow(message)
    expect(create.calls).toHaveLength(0)
    expect(picks).toHaveLength(0)
    expect(existsSync(envFile)).toBe(false)
  })

  it.each([
    ['payTo', { payTo: '0.0.777' }, 'payTo 0.0.777 differs'],
    ['network', { network: 'hedera:mainnet' }, 'network hedera:mainnet, expected'],
    ['asset', { asset: '0.0.999' }, 'asset 0.0.999, expected 0.0.0'],
    ['amount', { amount: '100000001' }, 'exceeds expected fee'],
  ])('refuses before creating any account when the 402 names another %s', async (_label, change, message) => {
    const quote = { ...QUOTE, accepts: [{ ...QUOTE.accepts[0], ...change }] }
    const { d, create, picks } = deps({ fetch: fakeFetch(['entry'], [], quote) })
    await expect(runSeed(['--accounts', '2', '--picks', '1'], d)).rejects.toThrow(message)
    expect(create.calls).toHaveLength(0)
    expect(picks).toHaveLength(0)
  })

  it('refuses before creating any account when ENTRY_FEE_TINYBAR is unset', async () => {
    vi.stubEnv('ENTRY_FEE_TINYBAR', '')
    const { d, create } = deps()
    await expect(runSeed(['--accounts', '2', '--picks', '1'], d)).rejects.toThrow('Missing ENTRY_FEE_TINYBAR')
    expect(create.calls).toHaveLength(0)
    expect(existsSync(envFile)).toBe(false)
  })

  it('creates accounts with --picks 0 and no payment', async () => {
    const { d, create } = deps()
    await runSeed(['--accounts', '1', '--picks', '0'], d)
    expect(create.calls).toHaveLength(1)
  })

  it('seeded account signs its own pick with its own key, and the signer refuses a payTo other than GHOST_ACCOUNT_ID', async () => {
    const key = PrivateKey.generateECDSA()
    const account = { accountId: '0.0.1001', privateKey: key.toStringDer(), evmAddress: '' }
    const req = { x402Version: 2, resource: { url: '/api/rounds/r/pick' }, scheme: 'exact', network: 'hedera:testnet', asset: '0.0.0', payTo: '0.0.777', amount: '1', maxTimeoutSeconds: 60, extra: { feePayer: '0.0.7162784' } }
    const terms = { ghost: GHOST, network: 'hedera:testnet', maxTinybar: '1' }
    await expect(defaultSignFor(account)(req, terms)).rejects.toThrow('payTo 0.0.777 differs')
    const header = await defaultSignFor(account)({ ...req, payTo: GHOST }, terms)
    const tx = Transaction.fromBytes(Buffer.from(JSON.parse(Buffer.from(header, 'base64').toString()).payload.transaction, 'base64')) as TransferTransaction
    expect(tx.hbarTransfersList.map((t) => t.accountId.toString())).toContain('0.0.1001')
    expect(key.publicKey.verifyTransaction(tx)).toBe(true)
    expect(PrivateKey.generateECDSA().publicKey.verifyTransaction(tx)).toBe(false)
  })

  it('does not sign when the 402 names a payTo other than GHOST_ACCOUNT_ID', async () => {
    const signed: string[] = []
    const signFor: SeedDeps['signFor'] = () => async (req) => {
      signed.push(req.payTo)
      return 'hdr'
    }
    const quote = { ...QUOTE, accepts: [{ ...QUOTE.accepts[0], payTo: '0.0.777' }] }
    const { d, create } = deps({ pick: payPick, fetch: fakeFetch(['entry'], [], quote), signFor })
    await expect(runSeed(['--accounts', '1', '--picks', '1', '--round', ROUND], d)).rejects.toThrow('payTo 0.0.777 differs from GHOST_ACCOUNT_ID')
    expect(create.calls).toHaveLength(0)
    expect(signed).toEqual([])
  })
})

describe('waitForAccount', () => {
  const MIRROR = 'https://mirror.test'
  const noSleep = async () => {}

  it('polls until the Mirror Node knows the account', async () => {
    const seen: string[] = []
    let calls = 0
    const f = (async (url: string) => {
      seen.push(String(url))
      calls++
      return new Response('{}', { status: calls < 3 ? 404 : 200 })
    }) as unknown as typeof fetch
    await waitForAccount({ fetch: f, mirrorUrl: MIRROR + '/', accountId: '0.0.11741920', sleep: noSleep })
    expect(calls).toBe(3)
    expect(seen[0]).toBe('https://mirror.test/api/v1/accounts/0.0.11741920')
  })

  it('retries after a network error', async () => {
    let calls = 0
    const f = (async () => {
      calls++
      if (calls === 1) throw new TypeError('fetch failed')
      return new Response('{}', { status: 200 })
    }) as unknown as typeof fetch
    await waitForAccount({ fetch: f, mirrorUrl: MIRROR, accountId: '0.0.5', sleep: noSleep })
    expect(calls).toBe(2)
  })

  it('gives up when the account never shows up', async () => {
    const f = (async () => new Response('{}', { status: 404 })) as unknown as typeof fetch
    await expect(
      waitForAccount({ fetch: f, mirrorUrl: MIRROR, accountId: '0.0.5', sleep: noSleep, attempts: 3, intervalMs: 1000 }),
    ).rejects.toThrow('is not on the Mirror Node after 3 s')
  })

  it('refuses an id that is not an account', async () => {
    const f = (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch
    await expect(waitForAccount({ fetch: f, mirrorUrl: MIRROR, accountId: '../x', sleep: noSleep })).rejects.toThrow('not an account id')
  })
})
