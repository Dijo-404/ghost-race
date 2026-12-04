import { describe, expect, it } from 'vitest'
import { AGENT_CONTEXT, checkPlan, runEns, viemPort, type EnsPort, type Grant } from './ens.js'

const OWNER = '0x00000000000000000000000000000000000000b1'
const HOT = '0x00000000000000000000000000000000000000c1'
const BASE: Record<string, string> = {
  ENS_PARENT: 'ghostrace.eth',
  GHOST_EVM_ADDRESS: '0x00000000000000000000000000000000000000a1',
  API_PUBLIC_URL: 'https://api.example.com/',
  GHOST_ACCOUNT_ID: '0.0.1001',
  TOPIC_COMMITS: '0.0.2001',
  TOPIC_ROUNDS: '0.0.2002',
  TOPIC_LEDGER: '0.0.2003',
  ENS_SCOPE_MECHANISM: 'per-key',
  ENS_OWNER_KEY: '0xdeadbeefdeadbeef',
}

function fakePort() {
  const writes: string[] = []
  const grantCalls: Grant[] = []
  const texts = new Map<string, string>()
  const granted = new Set<string>()
  const state = { owner: '', addr: '' }
  const port: EnsPort = {
    owner: async () => state.owner,
    createSubname: async (parent, label, owner) => {
      writes.push(`createSubname:${label}.${parent}`)
      state.owner = owner
    },
    addr: async () => state.addr,
    setAddr: async (_name, addr) => {
      writes.push('setAddr')
      state.addr = addr
    },
    text: async (_name, key) => texts.get(key) ?? '',
    setText: async (_name, key, value) => {
      writes.push(`setText:${key}`)
      texts.set(key, value)
    },
    hasGrant: async (_name, grant, account) => granted.has(JSON.stringify([grant, account])),
    grantSetText: async (_name, grant, account) => {
      writes.push('grant')
      grantCalls.push(grant)
      granted.add(JSON.stringify([grant, account]))
    },
  }
  return { port, writes, grantCalls, texts }
}

function setup(over: Record<string, string> = {}, port = fakePort()) {
  const values = { ...BASE, ...over }
  const lines: string[] = []
  const deps = {
    env: (name: string) => values[name] ?? '',
    keyAddress: (envName: string) => (envName === 'ENS_OWNER_KEY' ? OWNER : HOT),
    port: () => port.port,
    now: () => new Date('2026-12-05T10:00:00Z'),
    log: (line: string) => lines.push(line),
  }
  return { deps, lines, fake: port }
}

describe('ens script', () => {
  it('writes the steps in order on a first run', async () => {
    const { deps, fake, lines } = setup()
    await runEns([], deps)
    expect(fake.writes).toEqual([
      'createSubname:moth.ghostrace.eth',
      'setAddr',
      'setText:agent-context',
      'setText:agent-endpoint[x402]',
      'setText:hedera.account',
      'setText:hedera.topics',
      'setText:ghostrace.record',
      'grant',
    ])
    expect(lines).toContain('scope=per-key')
  })

  it('writes nothing on a second run', async () => {
    const { deps, fake } = setup()
    await runEns([], deps)
    fake.writes.length = 0
    await runEns([], deps)
    expect(fake.writes).toEqual([])
  })

  it('writes hedera.topics with keys in commits, rounds, ledger order', async () => {
    const { deps, fake } = setup()
    await runEns([], deps)
    expect(fake.texts.get('hedera.topics')).toBe('{"commits":"0.0.2001","rounds":"0.0.2002","ledger":"0.0.2003"}')
  })

  it('writes the initial ghostrace.record and strips the trailing slash from the endpoint', async () => {
    const { deps, fake } = setup()
    await runEns([], deps)
    expect(fake.texts.get('ghostrace.record')).toBe(
      '{"w":0,"l":0,"t":0,"n":0,"brier":null,"fortuneHit":"0/0","updated":"2026-12-05T10:00:00.000Z"}',
    )
    expect(fake.texts.get('agent-endpoint[x402]')).toBe('https://api.example.com/api')
  })

  it('per-key grants setText on ghostrace.record only', async () => {
    const { deps, fake } = setup({ ENS_SCOPE_MECHANISM: 'per-key' })
    await runEns([], deps)
    expect(fake.grantCalls).toEqual([{ mechanism: 'per-key', key: 'ghostrace.record' }])
  })

  it('per-type grants setText on text records only', async () => {
    const { deps, fake, lines } = setup({ ENS_SCOPE_MECHANISM: 'per-type' })
    await runEns([], deps)
    expect(fake.grantCalls).toEqual([{ mechanism: 'per-type' }])
    expect(lines).toContain('scope=per-type')
  })

  it.each([['unset', ''], ['not-expressible', 'per-role']])('%s mechanism sends no grant and fails', async (_label, mechanism) => {
    const { deps, fake, lines } = setup({ ENS_SCOPE_MECHANISM: mechanism })
    await expect(runEns([], deps)).rejects.toThrow(/per-key or per-type/)
    expect(fake.grantCalls).toEqual([])
    expect(fake.writes).toEqual([])
    expect(lines).toContain('scope=not-expressible')
  })

  it('dry-run lists the eight steps without touching the port', async () => {
    const { deps, lines } = setup({ ENS_SCOPE_MECHANISM: '' })
    deps.port = () => {
      throw new Error('dry-run must not open a port')
    }
    await runEns(['--dry-run'], deps)
    expect(lines).toHaveLength(9)
    expect(lines[0]).toMatch(/^1\. create-subname: moth\.ghostrace\.eth/)
    expect(lines[7]).toMatch(/^8\. grant-hot-key: blocked/)
    expect(lines[8]).toBe('scope=not-expressible')
  })

  it('rejects a bad Hedera account before any transaction', async () => {
    const { deps, fake } = setup({ GHOST_ACCOUNT_ID: 'ghost' })
    await expect(runEns([], deps)).rejects.toThrow(/GHOST_ACCOUNT_ID/)
    expect(fake.writes).toEqual([])
  })

  it('never prints the owner key', async () => {
    const { deps, lines } = setup()
    await runEns([], deps)
    expect(lines.join('\n')).not.toContain('0xdeadbeef')
  })

  it('keeps agent-context within 280 characters', () => {
    expect(AGENT_CONTEXT.length).toBeLessThanOrEqual(280)
  })

  it('refuses a real run while ENS_CONTRACTS are placeholders', () => {
    expect(() => viemPort('http://127.0.0.1:1', `0x${'11'.repeat(32)}`)).toThrow(/placeholder/)
  })

  it('checkPlan accepts the base plan', () => {
    expect(() => checkPlan({
      parent: 'ghostrace.eth',
      name: 'moth.ghostrace.eth',
      ghostAddr: BASE.GHOST_EVM_ADDRESS!,
      apiUrl: 'https://api.example.com',
      account: '0.0.1001',
      topics: { commits: '0.0.2001', rounds: '0.0.2002', ledger: '0.0.2003' },
      now: '2026-12-05T10:00:00.000Z',
    })).not.toThrow()
  })
})
