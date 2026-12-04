import { KeyList, PrivateKey } from '@hashgraph/sdk'
import type { Key, PublicKey } from '@hashgraph/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEcdsaAccount, runAccounts } from './accounts.js'
import type { AccountConnect } from './accounts.js'
import { ensureTopics, runTopics } from './topics.js'
import type { Env, Keys, Row, TopicConnect } from './topics.js'

const ghost = PrivateKey.generateECDSA()
const operator = PrivateKey.generateED25519()
const keys: Keys = { ghost: () => ghost.publicKey, operator: () => operator.publicKey }

function at(list: { memo: string; submitKey: Key }[], i: number) {
  const entry = list[i]
  if (!entry) throw new Error(`no topic at ${i}`)
  return entry
}

function fakeClient() {
  const created: { memo: string; submitKey: Key }[] = []
  let next = 9000
  return {
    created,
    client: {
      async createTopic(memo: string, submitKey: Key) {
        created.push({ memo, submitKey })
        next += 1
        return `0.0.${next}`
      },
    },
  }
}

function fakeTopicConnect(failMemo?: string) {
  const log = { opened: 0, closed: 0, created: [] as { memo: string; submitKey: Key }[] }
  const connect: TopicConnect = () => {
    log.opened += 1
    let next = 9000
    return {
      async createTopic(memo, submitKey) {
        if (memo === failMemo) throw new Error('network down')
        log.created.push({ memo, submitKey })
        next += 1
        return `0.0.${next}`
      },
      close() {
        log.closed += 1
      },
    }
  }
  return { connect, log }
}

function fakeAccountConnect(id = '0.0.9001') {
  const log = { opened: 0, closed: 0, created: [] as { key: PublicKey; initialHbar: number }[] }
  const connect: AccountConnect = () => {
    log.opened += 1
    return {
      async createAccount(key, initialHbar) {
        log.created.push({ key, initialHbar })
        return id
      },
      close() {
        log.closed += 1
      },
    }
  }
  return { connect, log }
}

async function captureLog(run: () => Promise<unknown>): Promise<string[]> {
  const lines: string[] = []
  const spy = vi.spyOn(console, 'log').mockImplementation((line: string) => lines.push(String(line)))
  try {
    await run()
  } finally {
    spy.mockRestore()
  }
  return lines
}

const allSet: Env = { TOPIC_COMMITS: '0.0.1', TOPIC_ROUNDS: '0.0.2', TOPIC_LEDGER: '0.0.3' }

describe('ensureTopics', () => {
  it('creates three topics with the fixed memos and submit keys', async () => {
    const fake = fakeClient()
    const rows = await ensureTopics(fake.client, {}, keys, false)
    expect(rows.map((r: Row) => [r.name, r.status, r.id])).toEqual([
      ['commits', 'created', '0.0.9001'],
      ['rounds', 'created', '0.0.9002'],
      ['ledger', 'created', '0.0.9003'],
    ])
    expect(fake.created.map((c) => c.memo)).toEqual([
      'ghost-race:commits',
      'ghost-race:rounds',
      'ghost-race:ledger',
    ])
    expect(at(fake.created, 0).submitKey.toString()).toBe(ghost.publicKey.toString())
    expect(at(fake.created, 1).submitKey.toString()).toBe(operator.publicKey.toString())
  })

  it('makes ledger a threshold 1 of 2 KeyList of ghost and operator, never a single operator key', async () => {
    const fake = fakeClient()
    await ensureTopics(fake.client, {}, keys, false)
    const ledger = at(fake.created, 2).submitKey
    expect(ledger).toBeInstanceOf(KeyList)
    const list = ledger as KeyList
    expect(list.threshold).toBe(1)
    expect(list._keys.map((k) => k.toString())).toEqual([ghost.publicKey.toString(), operator.publicKey.toString()])
  })

  it('plans three topics and records zero calls when the client is null (dry run)', async () => {
    const rows = await ensureTopics(null, {}, keys, false)
    expect(rows.map((r) => [r.name, r.status, r.id])).toEqual([
      ['commits', 'planned', null],
      ['rounds', 'planned', null],
      ['ledger', 'planned', null],
    ])
  })

  it('creates nothing when every TOPIC variable is set', async () => {
    const fake = fakeClient()
    const rows = await ensureTopics(fake.client, allSet, keys, false)
    expect(fake.created).toHaveLength(0)
    expect(rows.map((r) => [r.status, r.id])).toEqual([
      ['exists', '0.0.1'],
      ['exists', '0.0.2'],
      ['exists', '0.0.3'],
    ])
  })

  it('creates again when forced', async () => {
    const fake = fakeClient()
    await ensureTopics(fake.client, allSet, keys, true)
    expect(fake.created).toHaveLength(3)
  })

  it('reports each row as it lands, so a partial failure keeps the IDs already created', async () => {
    const fake = fakeClient()
    const seen: string[] = []
    const failing = {
      async createTopic(memo: string, submitKey: Key) {
        if (memo === 'ghost-race:rounds') throw new Error('network down')
        return fake.client.createTopic(memo, submitKey)
      },
    }
    await expect(ensureTopics(failing, {}, keys, false, (r) => seen.push(r.name))).rejects.toThrow('network down')
    expect(seen).toEqual(['commits'])
  })
})

const hederaVars = [
  'OPERATOR_ACCOUNT_ID',
  'OPERATOR_PRIVATE_KEY',
  'GHOST_ACCOUNT_ID',
  'GHOST_PRIVATE_KEY',
  'GHOST_EVM_KEY',
  'TOPIC_COMMITS',
  'TOPIC_ROUNDS',
  'TOPIC_LEDGER',
]

describe('scripts CLI with a fake client', () => {
  beforeEach(() => {
    for (const n of hederaVars) delete process.env[n]
  })
  afterEach(() => {
    for (const n of hederaVars) delete process.env[n]
  })

  function setPayer() {
    process.env.OPERATOR_ACCOUNT_ID = '0.0.5'
    process.env.OPERATOR_PRIVATE_KEY = operator.toStringRaw()
  }

  it('topics: exits with an error naming OPERATOR_ACCOUNT_ID and opens no client', async () => {
    const fake = fakeTopicConnect()
    await expect(runTopics([], fake.connect)).rejects.toThrow('OPERATOR_ACCOUNT_ID')
    expect(fake.log.opened).toBe(0)
  })

  it('topics: dry run needs no payer, makes no client and plans three topics', async () => {
    const fake = fakeTopicConnect()
    const lines = await captureLog(() => runTopics(['--dry-run'], fake.connect))
    expect(fake.log.opened).toBe(0)
    expect(lines.some((l) => l.includes('| commits | (planned) |'))).toBe(true)
  })

  it('topics: creates three topics on the open client and closes it once', async () => {
    setPayer()
    process.env.GHOST_PRIVATE_KEY = ghost.toStringDer()
    const fake = fakeTopicConnect()
    await captureLog(() => runTopics([], fake.connect))
    expect(fake.log.opened).toBe(1)
    expect(fake.log.created.map((c) => c.memo)).toEqual([
      'ghost-race:commits',
      'ghost-race:rounds',
      'ghost-race:ledger',
    ])
    expect(fake.log.closed).toBe(1)
  })

  it('topics: closes the client even when a create fails', async () => {
    setPayer()
    process.env.GHOST_PRIVATE_KEY = ghost.toStringDer()
    const fake = fakeTopicConnect('ghost-race:rounds')
    await expect(captureLog(() => runTopics([], fake.connect))).rejects.toThrow('network down')
    expect(fake.log.closed).toBe(1)
  })

  it('topics: with every TOPIC variable set, creates nothing and opens no client', async () => {
    setPayer()
    process.env.TOPIC_COMMITS = '0.0.1'
    process.env.TOPIC_ROUNDS = '0.0.2'
    process.env.TOPIC_LEDGER = '0.0.3'
    const fake = fakeTopicConnect()
    await captureLog(() => runTopics([], fake.connect))
    expect(fake.log.opened).toBe(0)
    expect(fake.log.created).toHaveLength(0)
  })

  it('topics: rejects an unknown flag before any client is made', async () => {
    setPayer()
    const fake = fakeTopicConnect()
    await expect(runTopics(['--dryrun'], fake.connect)).rejects.toThrow('--dryrun')
    expect(fake.log.opened).toBe(0)
  })

  it('accounts: exits with an error naming OPERATOR_PRIVATE_KEY when it is unset', async () => {
    process.env.OPERATOR_ACCOUNT_ID = '0.0.5'
    const fake = fakeAccountConnect()
    await expect(runAccounts([], fake.connect)).rejects.toThrow('OPERATOR_PRIVATE_KEY')
    expect(fake.log.opened).toBe(0)
  })

  it('accounts: reports an existing ghost account and makes no client when GHOST_ACCOUNT_ID is set', async () => {
    setPayer()
    process.env.GHOST_ACCOUNT_ID = '0.0.7'
    const fake = fakeAccountConnect()
    const lines = await captureLog(() => runAccounts([], fake.connect))
    expect(lines).toContain('# ghost account exists')
    expect(lines).toContain('GHOST_ACCOUNT_ID=0.0.7')
    expect(lines.some((l) => l.includes('GHOST_PRIVATE_KEY='))).toBe(false)
    expect(fake.log.opened).toBe(0)
  })

  it('accounts: creates a ghost account and prints the new DER key once', async () => {
    setPayer()
    const fake = fakeAccountConnect('0.0.9001')
    const lines = await captureLog(() => runAccounts([], fake.connect))
    expect(fake.log.created).toHaveLength(1)
    expect(fake.log.created[0]?.initialHbar).toBe(10)
    const keyLines = lines.filter((l) => l.startsWith('GHOST_PRIVATE_KEY='))
    expect(keyLines).toHaveLength(1)
    expect(keyLines[0]).toContain('paste into .env')
    expect(lines).toContain('GHOST_ACCOUNT_ID=0.0.9001')
    expect(fake.log.closed).toBe(1)
  })

  it('accounts: the printed key parses back to the created account key and EVM address', async () => {
    setPayer()
    const fake = fakeAccountConnect()
    const lines = await captureLog(() => runAccounts([], fake.connect))
    const printed = lines.find((l) => l.startsWith('GHOST_PRIVATE_KEY='))?.slice('GHOST_PRIVATE_KEY='.length).split(' ')[0]
    const parsed = PrivateKey.fromStringDer(printed ?? '')
    const created = fake.log.created[0]?.key
    expect(parsed.publicKey.toStringRaw()).toBe(created?.toStringRaw())
    expect(lines).toContain(`# ghost account created, EVM address ${created?.toEvmAddress()}`)
  })

  it('accounts: --force creates again even when GHOST_ACCOUNT_ID is set', async () => {
    setPayer()
    process.env.GHOST_ACCOUNT_ID = '0.0.7'
    const fake = fakeAccountConnect('0.0.9002')
    const lines = await captureLog(() => runAccounts(['--force'], fake.connect))
    expect(fake.log.created).toHaveLength(1)
    expect(lines).toContain('GHOST_ACCOUNT_ID=0.0.9002')
  })

  it('accounts: reuses an existing GHOST_PRIVATE_KEY and never prints it', async () => {
    setPayer()
    const existing = PrivateKey.generateECDSA()
    process.env.GHOST_PRIVATE_KEY = existing.toStringRaw()
    const fake = fakeAccountConnect()
    const lines = await captureLog(() => runAccounts([], fake.connect))
    expect(fake.log.created[0]?.key.toStringRaw()).toBe(existing.publicKey.toStringRaw())
    expect(lines.some((l) => l.includes('GHOST_PRIVATE_KEY='))).toBe(false)
    expect(lines.some((l) => l.includes(existing.toStringRaw()))).toBe(false)
  })

  it('accounts: GHOST_EVM_KEY is never printed', async () => {
    setPayer()
    process.env.GHOST_EVM_KEY = 'evm-secret-marker'
    const fake = fakeAccountConnect()
    const lines = await captureLog(() => runAccounts([], fake.connect))
    expect(lines.some((l) => l.includes('evm-secret-marker'))).toBe(false)
  })

  it('accounts: --dry-run makes no client and prints no key even with payer unset', async () => {
    const fake = fakeAccountConnect()
    const lines = await captureLog(() => runAccounts(['--dry-run'], fake.connect))
    expect(fake.log.opened).toBe(0)
    expect(lines.some((l) => l.startsWith('# dry run: would create ghost account'))).toBe(true)
    expect(lines.some((l) => l.includes('GHOST_PRIVATE_KEY='))).toBe(false)
  })

  it('accounts: rejects an unknown flag before any client is made', async () => {
    setPayer()
    const fake = fakeAccountConnect()
    await expect(runAccounts(['--dryrun'], fake.connect)).rejects.toThrow('--dryrun')
    expect(fake.log.opened).toBe(0)
  })

  it('accounts: closes the client even when account creation fails', async () => {
    setPayer()
    let closed = 0
    const failing: AccountConnect = () => ({
      createAccount: () => Promise.reject(new Error('network down')),
      close: () => {
        closed += 1
      },
    })
    const opts = { payerId: '0.0.5', payerKey: operator.toStringRaw(), network: 'testnet', initialHbar: 10 }
    await expect(createEcdsaAccount(opts, failing)).rejects.toThrow('network down')
    expect(closed).toBe(1)
  })
})

describe('createEcdsaAccount', () => {
  it('returns the key in DER form, which parses back to the same public key and EVM address', async () => {
    const fake = fakeAccountConnect('0.0.9001')
    const account = await createEcdsaAccount(
      { payerId: '0.0.5', payerKey: operator.toStringRaw(), network: 'testnet', initialHbar: 10 },
      fake.connect,
    )
    const parsed = PrivateKey.fromStringDer(account.privateKey)
    expect(account.accountId).toBe('0.0.9001')
    expect(parsed.publicKey.toStringRaw()).toBe(fake.log.created[0]?.key.toStringRaw())
    expect(parsed.publicKey.toEvmAddress()).toBe(account.evmAddress)
  })
})
