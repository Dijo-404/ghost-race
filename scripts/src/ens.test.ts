import { describe, expect, it } from 'vitest'
import { encodeFunctionData, isAddress, toFunctionSelector, type Hex } from 'viem'
import {
  addrResource,
  AGENT_CONTEXT,
  checkPlan,
  dnsName,
  ENS_CONTRACTS,
  ENS_OWNER,
  resolverAbi,
  ROLE_SET_ADDR,
  ROLE_SET_TEXT,
  runEns,
  setterFor,
  textResource,
  type EnsDeps,
  type EnsPort,
  type Plan,
} from './ens.js'

const HOT = '0x00000000000000000000000000000000000000c1'
const OTHER = '0x00000000000000000000000000000000000000d9'
const NAME = 'moth.ghost-run.eth'
const BASE: Record<string, string> = {
  ENS_NAME: NAME,
  GHOST_EVM_ADDRESS: '0x00000000000000000000000000000000000000a1',
  API_PUBLIC_URL: 'https://api.example.com/',
  GHOST_ACCOUNT_ID: '0.0.1001',
  TOPIC_COMMITS: '0.0.2001',
  TOPIC_ROUNDS: '0.0.2002',
  TOPIC_LEDGER: '0.0.2003',
  ENS_SCOPE_MECHANISM: 'per-key',
}

const GOOD_PLAN: Plan = {
  name: NAME,
  ghostAddr: BASE.GHOST_EVM_ADDRESS!,
  apiUrl: 'https://api.example.com',
  account: '0.0.1001',
  topics: { commits: '0.0.2001', rounds: '0.0.2002', ledger: '0.0.2003' },
  now: '2026-12-05T10:00:00.000Z',
}

function fakePort() {
  const writes: string[] = []
  const grants: string[] = []
  const simulated: string[] = []
  const texts = new Map<string, string>()
  const roles = new Set<string>()
  let addr: string | null = null
  let resolver: string = ENS_CONTRACTS.resolver
  let n = 0
  const hash = () => `0x${(++n).toString(16).padStart(64, '0')}` as Hex
  const port: EnsPort = {
    resolverOf: async () => resolver,
    addr: async () => addr,
    setAddr: async (_name, value) => {
      writes.push('setAddr')
      addr = value
      return hash()
    },
    text: async (_name, key) => texts.get(key) ?? null,
    setText: async (_name, key, value) => {
      writes.push(`setText:${key}`)
      texts.set(key, value)
      return hash()
    },
    hasRole: async (resource, role, account) => roles.has(`${resource}:${role}:${account.toLowerCase()}`),
    grantSetter: async (key, account) => {
      writes.push('grantSetter')
      grants.push(key)
      roles.add(`${textResource(key)}:${ROLE_SET_TEXT}:${account.toLowerCase()}`)
      return hash()
    },
    simulateSetText: async (_name, key) => {
      simulated.push(`setText:${key}`)
    },
    simulateGrant: async (key) => {
      simulated.push(`grant:${key}`)
    },
  }
  return {
    port,
    writes,
    grants,
    simulated,
    texts,
    roles,
    setResolver: (value: string) => (resolver = value),
  }
}

function setup(over: Record<string, string> = {}, fake = fakePort(), owner: string = ENS_OWNER) {
  const values = { ...BASE, ...over }
  const lines: string[] = []
  const deps: EnsDeps = {
    env: (name) => values[name] ?? '',
    keyAddress: (envName) => (envName === 'ENS_OWNER_KEY' ? owner : HOT),
    port: () => fake.port,
    now: () => new Date('2026-12-05T10:00:00Z'),
    log: (line) => lines.push(line),
  }
  return { deps, lines, fake }
}

describe('ENS contract pins', () => {
  it('selectors match the live resolver ABI', () => {
    expect(toFunctionSelector('setAddress(bytes,uint256,bytes)')).toBe('0xb4436dde')
    expect(toFunctionSelector('setText(bytes,string,string)')).toBe('0xc7279f88')
    expect(toFunctionSelector('grantSetterRoles(bytes,address)')).toBe('0xccd3eaff')
    expect(toFunctionSelector('hasRoles(uint256,uint256,address)')).toBe('0xd3bf89b1')
    expect(toFunctionSelector('EACUnauthorizedAccountRoles(uint256,uint256,address)')).toBe('0x4b27a133')
  })

  it('ABI has no ENSv1 setAddr or text(bytes32) functions', () => {
    const names = resolverAbi.filter((item) => item.type === 'function').map((item) => item.name)
    expect(names).not.toContain('setAddr')
    expect(names).not.toContain('text')
    expect(toFunctionSelector('setAddr(bytes32,address)')).toBe('0xd5fa2b00')
    expect(encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: ['0x', 'k', ''] }).slice(0, 10)).toBe('0xc7279f88')
  })

  it('role bits and resource ids match the live resolver', () => {
    expect(ROLE_SET_TEXT).toBe(0x10n)
    expect(ROLE_SET_ADDR).toBe(1n)
    expect(textResource('ghostrace.record')).toBe(0x5f31a867fde4f36031f8124479ebf1dec4da6aa017f07d154c102eff6e89e38en)
    expect(addrResource()).toBe(0xc6bb06cb7f92603de181bf256cd16846b93b752a170ff24824098b31aa008a7en)
  })

  it('setter calldata carries the setText selector and the record key', () => {
    expect(setterFor('ghostrace.record').slice(0, 10)).toBe('0xc7279f88')
  })

  it('names are DNS wire bytes, not namehash', () => {
    expect(dnsName(NAME)).toBe('0x046d6f74680967686f73742d72756e0365746800')
  })

  it('resolver and owner addresses are valid EIP-55 addresses', () => {
    expect(isAddress(ENS_CONTRACTS.resolver, { strict: true })).toBe(true)
    expect(isAddress(ENS_OWNER, { strict: true })).toBe(true)
  })
})

describe('ens script', () => {
  it('writes the steps in order on a first run and grants only the record key', async () => {
    const { deps, fake, lines } = setup()
    await runEns([], deps)
    expect(fake.writes).toEqual([
      'setAddr',
      'setText:agent-context',
      'setText:agent-endpoint[x402]',
      'setText:hedera.account',
      'setText:hedera.topics',
      'setText:ghostrace.record',
      'grantSetter',
    ])
    expect(fake.grants).toEqual(['ghostrace.record'])
    expect(lines).toContain('scope=per-key')
  })

  it('grants the hot key setText on ghostrace.record and no addr role', async () => {
    const { deps, fake } = setup()
    await runEns([], deps)
    expect([...fake.roles]).toEqual([`${textResource('ghostrace.record')}:16:${HOT.toLowerCase()}`])
  })

  it('writes nothing on a second run', async () => {
    const { deps, fake } = setup()
    await runEns([], deps)
    fake.writes.length = 0
    fake.grants.length = 0
    await runEns([], deps)
    expect(fake.writes).toEqual([])
    expect(fake.grants).toEqual([])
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
    expect(fake.texts.get('agent-context')).toBe(AGENT_CONTEXT)
  })

  it('keeps agent-context within 280 characters', () => {
    expect(AGENT_CONTEXT.length).toBeLessThanOrEqual(280)
  })

  it.each([
    ['unset', ''],
    ['not-expressible', 'per-type'],
  ])('%s scope sends nothing and fails before any write', async (_label, scope) => {
    const { deps, fake, lines } = setup({ ENS_SCOPE_MECHANISM: scope })
    await expect(runEns([], deps)).rejects.toThrow(/per-key/)
    expect(fake.writes).toEqual([])
    expect(fake.grants).toEqual([])
    expect(lines).toContain('scope=not-expressible')
  })

  it('refuses when ENS_OWNER_KEY does not derive to the ENS owner, with no write', async () => {
    const { deps, fake } = setup({}, fakePort(), OTHER)
    await expect(runEns([], deps)).rejects.toThrow(/Refusing to run/)
    expect(fake.writes).toEqual([])
    expect(fake.simulated).toEqual([])
  })

  it('refuses when the hot key is the owner', async () => {
    const { deps, fake } = setup()
    deps.keyAddress = () => ENS_OWNER
    await expect(runEns([], deps)).rejects.toThrow(/must differ/)
    expect(fake.writes).toEqual([])
  })

  it('refuses before any write when the name does not resolve to the live resolver', async () => {
    const fake = fakePort()
    fake.setResolver('0x00000000000000000000000000000000000000d0')
    const { deps } = setup({}, fake)
    await expect(runEns([], deps)).rejects.toThrow(/Refusing to write/)
    expect(fake.writes).toEqual([])
  })

  it('refuses to grant when the hot key already holds the addr role', async () => {
    const fake = fakePort()
    fake.roles.add(`${addrResource()}:${ROLE_SET_ADDR}:${HOT.toLowerCase()}`)
    const { deps } = setup({}, fake)
    await expect(runEns([], deps)).rejects.toThrow(/addr role/)
    expect(fake.grants).toEqual([])
  })

  it('dry-run lists the eight steps with no port opened', async () => {
    const { deps, lines } = setup({ ENS_SCOPE_MECHANISM: 'per-key' })
    deps.port = () => {
      throw new Error('dry-run must not open a port')
    }
    await runEns(['--dry-run'], deps)
    expect(lines).toHaveLength(9)
    expect(lines[0]).toMatch(/^1\. resolver: ENS_NAME resolves/)
    expect(lines[7]).toMatch(/^8\. grant-hot-key: hot key gets setText on ghostrace.record only/)
    expect(lines[8]).toBe('scope=per-key')
  })

  it('dry-run with ENS_SIMULATE=1 only simulates the owner writes', async () => {
    const { deps, fake, lines } = setup({ ENS_SIMULATE: '1' })
    await runEns(['--dry-run'], deps)
    expect(fake.simulated).toEqual(['setText:ghostrace.record', 'grant:ghostrace.record'])
    expect(fake.writes).toEqual([])
    expect(lines).toContain('simulate grant setText ghostrace.record to hot key: ok')
  })

  it('dry-run simulation refuses a wrong owner key', async () => {
    const { deps, fake } = setup({ ENS_SIMULATE: '1' }, fakePort(), OTHER)
    await expect(runEns(['--dry-run'], deps)).rejects.toThrow(/Refusing to run/)
    expect(fake.simulated).toEqual([])
  })

  it('rejects a bad Hedera account before any transaction', async () => {
    const { deps, fake } = setup({ GHOST_ACCOUNT_ID: 'ghost' })
    await expect(runEns([], deps)).rejects.toThrow(/GHOST_ACCOUNT_ID/)
    expect(fake.writes).toEqual([])
  })

  it('checkPlan accepts the base plan', () => {
    expect(() => checkPlan(GOOD_PLAN)).not.toThrow()
  })

  it.each([
    ['plain http', 'http://api.example.com'],
    ['localhost', 'https://localhost:8003'],
    ['loopback IP', 'https://127.0.0.1:8003'],
    ['query', 'https://api.example.com?x=1'],
    ['fragment', 'https://api.example.com#f'],
    ['trailing /api', 'https://api.example.com/api'],
    ['trailing /api/', 'https://api.example.com/api/'],
  ])('checkPlan rejects API_PUBLIC_URL with %s', (_label, apiUrl) => {
    expect(() => checkPlan({ ...GOOD_PLAN, apiUrl })).toThrow(/API_PUBLIC_URL/)
  })
})
