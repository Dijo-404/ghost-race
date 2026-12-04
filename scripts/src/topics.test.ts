import { KeyList, PrivateKey } from '@hashgraph/sdk'
import type { Key } from '@hashgraph/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import accounts from './accounts.js'
import { ensureTopics } from './topics.js'
import type { Env, Keys, Row } from './topics.js'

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

describe('accounts payer check', () => {
  const names = ['OPERATOR_ACCOUNT_ID', 'OPERATOR_PRIVATE_KEY']
  beforeEach(() => {
    for (const n of names) delete process.env[n]
  })
  afterEach(() => {
    for (const n of names) delete process.env[n]
  })

  it('exits with an error naming OPERATOR_PRIVATE_KEY when it is unset', async () => {
    process.env.OPERATOR_ACCOUNT_ID = '0.0.5'
    await expect(accounts([])).rejects.toThrow('OPERATOR_PRIVATE_KEY')
  })

  it('reports an existing ghost account and makes no network call when GHOST_ACCOUNT_ID is set', async () => {
    process.env.OPERATOR_ACCOUNT_ID = '0.0.5'
    process.env.OPERATOR_PRIVATE_KEY = operator.toStringRaw()
    process.env.GHOST_ACCOUNT_ID = '0.0.7'
    const lines: string[] = []
    const spy = vi.spyOn(console, 'log').mockImplementation((line: string) => lines.push(String(line)))
    try {
      await accounts([])
    } finally {
      spy.mockRestore()
      delete process.env.GHOST_ACCOUNT_ID
    }
    expect(lines).toContain('# ghost account exists')
    expect(lines).toContain('GHOST_ACCOUNT_ID=0.0.7')
    expect(lines.some((l) => l.includes('GHOST_PRIVATE_KEY='))).toBe(false)
  })
})
