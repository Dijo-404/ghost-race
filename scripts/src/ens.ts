import {
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  encodePacked,
  http,
  isAddress,
  keccak256,
  stringToHex,
  toHex,
  type Address,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { normalize, packetToBytes } from 'viem/ens'
import { need, opt } from './env.js'

// Live PermissionedResolver on Sepolia (ENSv2 beta). moth.<parent> resolves here by wildcard, so no registry write is needed.
export const ENS_CONTRACTS: { resolver: Address } = { resolver: '0xadFf96815051fD1Cb5C0f5c68b98F60eE747E149' }
export const ENS_OWNER: Address = '0xce29dF297bB33A73a4D1FC6F4A81Da979A356861'
export const RECORD_KEY = 'ghostrace.record'
export const ROLE_SET_ADDR = 1n
export const ROLE_SET_TEXT = 0x10n
export const ROOT_RESOURCE = 0n
export const COIN_ETH = 60n

export const resolverAbi = [
  {
    type: 'function',
    name: 'setAddress',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'name', type: 'bytes' },
      { name: 'coinType', type: 'uint256' },
      { name: 'addressBytes', type: 'bytes' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'setText',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'name', type: 'bytes' },
      { name: 'key', type: 'string' },
      { name: 'value', type: 'string' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'grantSetterRoles',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'setter', type: 'bytes' },
      { name: 'account', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'hasRoles',
    stateMutability: 'view',
    inputs: [
      { name: 'resource', type: 'uint256' },
      { name: 'roleBitmap', type: 'uint256' },
      { name: 'account', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'error',
    name: 'EACUnauthorizedAccountRoles',
    inputs: [
      { name: 'resource', type: 'uint256' },
      { name: 'roleBitmap', type: 'uint256' },
      { name: 'account', type: 'address' },
    ],
  },
] as const

export const AGENT_CONTEXT =
  'Race ghost: seals one UP, DOWN or FLAT move per 5-minute ETH/USDC round on Hedera before the round opens, then reveals plan and salt. Players verify it in the browser.'
const HEDERA_ID = /^0\.0\.\d+$/
const ENS_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/

export const dnsName = (name: string): Hex => toHex(packetToBytes(normalize(name)))
// Enhanced Access Control keys a text grant by keccak256 of the record key, with no name node.
export const textResource = (key: string): bigint => BigInt(keccak256(stringToHex(key)))
export const addrResource = (): bigint => BigInt(keccak256(encodePacked(['uint256'], [COIN_ETH])))
// The setter is setText calldata; the resolver reads only its selector and key.
export const setterFor = (key: string): Hex => encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: ['0x', key, ''] })

export function parseScope(value: string): 'per-key' | 'not-expressible' {
  return value === 'per-key' ? 'per-key' : 'not-expressible'
}

export type EnsPort = {
  resolverOf(name: string): Promise<string | null>
  addr(name: string): Promise<string | null>
  setAddr(name: string, addr: Hex): Promise<Hex>
  text(name: string, key: string): Promise<string | null>
  setText(name: string, key: string, value: string): Promise<Hex>
  hasRole(resource: bigint, role: bigint, account: string): Promise<boolean>
  grantSetter(key: string, account: string): Promise<Hex>
  simulateSetText(name: string, key: string, value: string): Promise<void>
  simulateGrant(key: string, account: string): Promise<void>
}

export type Plan = {
  name: string
  ghostAddr: string
  apiUrl: string
  account: string
  topics: { commits: string; rounds: string; ledger: string }
  now: string
}

export function buildPlan(read: (name: string) => string, now: Date): Plan {
  return {
    name: read('ENS_NAME'),
    ghostAddr: read('GHOST_EVM_ADDRESS'),
    apiUrl: read('API_PUBLIC_URL').replace(/\/+$/, ''),
    account: read('GHOST_ACCOUNT_ID'),
    topics: { commits: read('TOPIC_COMMITS'), rounds: read('TOPIC_ROUNDS'), ledger: read('TOPIC_LEDGER') },
    now: now.toISOString(),
  }
}

const LOOPBACK = /(^|\.)localhost$|^\[::1\]$|^127\.|^0\.0\.0\.0$/

function publicUrlOk(value: string): boolean {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return false
  }
  return (
    url.protocol === 'https:' &&
    !LOOPBACK.test(url.hostname) &&
    url.search === '' &&
    url.hash === '' &&
    !/\/api$/.test(url.pathname.replace(/\/+$/, ''))
  )
}

export function checkPlan(plan: Plan): void {
  const bad: string[] = []
  if (!ENS_NAME.test(plan.name)) bad.push('ENS_NAME must be a lowercase ENS name, for example moth.ghostrace.eth')
  if (!isAddress(plan.ghostAddr)) bad.push('GHOST_EVM_ADDRESS must be a 0x EVM address')
  if (!publicUrlOk(plan.apiUrl)) bad.push('API_PUBLIC_URL must be an https URL on a public host, with no query, fragment or trailing /api')
  if (!HEDERA_ID.test(plan.account)) bad.push('GHOST_ACCOUNT_ID must look like 0.0.N')
  for (const [key, id] of Object.entries(plan.topics)) {
    if (!HEDERA_ID.test(id)) bad.push(`TOPIC_${key.toUpperCase()} must look like 0.0.N`)
  }
  if (bad.length > 0) throw new Error(bad.join('\n'))
}

export const topicsJson = (plan: Plan) => JSON.stringify({ commits: plan.topics.commits, rounds: plan.topics.rounds, ledger: plan.topics.ledger })
export const recordJson = (plan: Plan) => JSON.stringify({ w: 0, l: 0, t: 0, n: 0, brier: null, fortuneHit: '0/0', updated: plan.now })

export function requireOwner(address: string): void {
  if (address.toLowerCase() !== ENS_OWNER.toLowerCase()) {
    throw new Error(`ENS_OWNER_KEY derives to ${address}, expected ${ENS_OWNER}. Refusing to run.`)
  }
}

type Ctx = { plan: Plan; hot: string }
type Step = {
  name: string
  detail: (plan: Plan) => string
  run: (port: EnsPort, ctx: Ctx) => Promise<Hex | null>
}

function textStep(name: string, key: string, value: (plan: Plan) => string): Step {
  return {
    name,
    detail: (plan) => `${key} = ${value(plan)}`,
    run: async (port, { plan }) => {
      const want = value(plan)
      if ((await port.text(plan.name, key)) === want) return null
      return port.setText(plan.name, key, want)
    },
  }
}

export const steps: Step[] = [
  {
    name: 'resolver',
    detail: () => 'ENS_NAME resolves to ENS_CONTRACTS.resolver by wildcard, no transaction',
    run: async (port, { plan }) => {
      const resolver = await port.resolverOf(plan.name)
      if (resolver?.toLowerCase() !== ENS_CONTRACTS.resolver.toLowerCase()) {
        throw new Error(`${plan.name} resolves to ${resolver}, not ENS_CONTRACTS.resolver. Refusing to write.`)
      }
      return null
    },
  },
  {
    name: 'addr',
    detail: (plan) => `addr(60) = ${plan.ghostAddr}`,
    run: async (port, { plan }) => {
      if ((await port.addr(plan.name))?.toLowerCase() === plan.ghostAddr.toLowerCase()) return null
      return port.setAddr(plan.name, plan.ghostAddr as Hex)
    },
  },
  textStep('agent-context', 'agent-context', () => AGENT_CONTEXT),
  textStep('agent-endpoint', 'agent-endpoint[x402]', (plan) => `${plan.apiUrl}/api`),
  textStep('hedera-account', 'hedera.account', (plan) => plan.account),
  textStep('hedera-topics', 'hedera.topics', topicsJson),
  {
    name: 'ghostrace-record',
    detail: (plan) => `${RECORD_KEY} = ${recordJson(plan)} when absent`,
    run: async (port, { plan }) => {
      if (await port.text(plan.name, RECORD_KEY)) return null
      return port.setText(plan.name, RECORD_KEY, recordJson(plan))
    },
  },
  {
    name: 'grant-hot-key',
    detail: () => `hot key gets setText on ${RECORD_KEY} only (per-key), no addr role`,
    run: async (port, { hot }) => {
      if (await port.hasRole(addrResource(), ROLE_SET_ADDR, hot)) {
        throw new Error('hot key already holds the addr role. Refusing to grant.')
      }
      if (await port.hasRole(ROOT_RESOURCE, ROLE_SET_TEXT, hot)) {
        throw new Error('hot key holds root setText: scope is not per-key. Refusing to grant.')
      }
      if (await port.hasRole(textResource(RECORD_KEY), ROLE_SET_TEXT, hot)) return null
      const hash = await port.grantSetter(RECORD_KEY, hot)
      if (!(await port.hasRole(textResource(RECORD_KEY), ROLE_SET_TEXT, hot))) {
        throw new Error('grant read-back shows no setText role for the hot key')
      }
      return hash
    },
  },
]

export type EnsDeps = {
  env: (name: string) => string
  keyAddress: (envName: string) => string
  port: () => EnsPort
  now: () => Date
  log: (line: string) => void
}

const READ_KEYS = ['agent-context', 'agent-endpoint[x402]', 'hedera.account', 'hedera.topics', RECORD_KEY]

export async function runEns(argv: string[], deps: EnsDeps): Promise<void> {
  const dry = argv.includes('--dry-run')
  const scope = parseScope(deps.env('ENS_SCOPE_MECHANISM'))
  const strict = (name: string): string => {
    const value = deps.env(name)
    if (value === '') throw new Error(`Missing ${name}. Set it in the repo-root .env (copy .env.example and fill in the value).`)
    return value
  }

  if (dry) {
    const shown = buildPlan((name) => deps.env(name) || `<${name}>`, deps.now())
    steps.forEach((step, i) => deps.log(`${i + 1}. ${step.name}: ${step.detail(shown)}`))
    deps.log(`scope=${scope}`)
    if (deps.env('ENS_SIMULATE') !== '1') return
    const plan = buildPlan(strict, deps.now())
    checkPlan(plan)
    requireOwner(deps.keyAddress('ENS_OWNER_KEY'))
    const hot = deps.keyAddress('ENS_HOT_KEY')
    const port = deps.port()
    await port.simulateSetText(plan.name, RECORD_KEY, recordJson(plan))
    deps.log(`simulate setText ${RECORD_KEY}: ok`)
    await port.simulateGrant(RECORD_KEY, hot)
    deps.log(`simulate grant setText ${RECORD_KEY} to hot key: ok`)
    return
  }

  if (scope !== 'per-key') {
    deps.log('scope=not-expressible')
    throw new Error('ENS_SCOPE_MECHANISM must be per-key, the only scope this resolver enforces. Nothing was written or granted.')
  }

  const plan = buildPlan(strict, deps.now())
  checkPlan(plan)
  const owner = deps.keyAddress('ENS_OWNER_KEY')
  requireOwner(owner)
  const hot = deps.keyAddress('ENS_HOT_KEY')
  if (hot.toLowerCase() === owner.toLowerCase()) throw new Error('ENS_HOT_KEY must differ from ENS_OWNER_KEY')
  const port = deps.port()
  const ctx: Ctx = { plan, hot }

  for (const step of steps) {
    const hash = await step.run(port, ctx)
    deps.log(`${step.name}: ${hash === null ? 'skipped' : `written ${hash}`}`)
  }

  deps.log(`read-back ${plan.name}:`)
  const resolver = await port.resolverOf(plan.name)
  deps.log(`  resolver=${resolver}`)
  deps.log(`  addr=${await port.addr(plan.name)}`)
  for (const key of READ_KEYS) deps.log(`  text[${key}]=${await port.text(plan.name, key)}`)
  if (await port.hasRole(addrResource(), ROLE_SET_ADDR, hot)) throw new Error('hot key holds the addr role after the run')
  if (await port.hasRole(ROOT_RESOURCE, ROLE_SET_TEXT, hot)) throw new Error('hot key holds root setText: scope is not per-key')
  deps.log(`  hot key setText ${RECORD_KEY} grant=${await port.hasRole(textResource(RECORD_KEY), ROLE_SET_TEXT, hot)}`)
  deps.log(`  hot key addr grant=false`)
  deps.log(`scope=${scope}`)
  deps.log(`README: the ghost hot key can call setText on ${RECORD_KEY} only, resolver-wide. It cannot write addr.`)
}

export function viemPort(rpcUrl: string, ownerKey: Hex): EnsPort {
  const transport = http(rpcUrl)
  const account = privateKeyToAccount(ownerKey)
  const pub = createPublicClient({ chain: sepolia, transport })
  const wallet = createWalletClient({ account, chain: sepolia, transport })
  const address = ENS_CONTRACTS.resolver
  const send = async (hash: Promise<Hex>): Promise<Hex> => {
    const tx = await hash
    const receipt = await pub.waitForTransactionReceipt({ hash: tx })
    if (receipt.status !== 'success') throw new Error(`transaction ${tx} reverted`)
    return tx
  }

  return {
    resolverOf: async (name) => (await pub.getEnsResolver({ name: normalize(name) })) ?? null,
    addr: (name) => pub.getEnsAddress({ name: normalize(name) }),
    setAddr: (name, addr) =>
      send(wallet.writeContract({ chain: sepolia, account, address, abi: resolverAbi, functionName: 'setAddress', args: [dnsName(name), COIN_ETH, addr] })),
    text: (name, key) => pub.getEnsText({ name: normalize(name), key }),
    setText: (name, key, value) =>
      send(wallet.writeContract({ chain: sepolia, account, address, abi: resolverAbi, functionName: 'setText', args: [dnsName(name), key, value] })),
    hasRole: (resource, role, acct) =>
      pub.readContract({ address, abi: resolverAbi, functionName: 'hasRoles', args: [resource, role, acct as Address] }),
    grantSetter: (key, acct) =>
      send(wallet.writeContract({ chain: sepolia, account, address, abi: resolverAbi, functionName: 'grantSetterRoles', args: [setterFor(key), acct as Address] })),
    simulateSetText: async (name, key, value) => {
      await pub.simulateContract({ address, abi: resolverAbi, functionName: 'setText', args: [dnsName(name), key, value], account: account.address })
    },
    simulateGrant: async (key, acct) => {
      await pub.simulateContract({ address, abi: resolverAbi, functionName: 'grantSetterRoles', args: [setterFor(key), acct as Address], account: account.address })
    },
  }
}

export default function ens(argv: string[]): Promise<void> {
  return runEns(argv, {
    env: (name) => opt(name, ''),
    keyAddress: (envName) => privateKeyToAccount(need(envName) as Hex).address,
    port: () => viemPort(need('SEPOLIA_RPC_URL'), need('ENS_OWNER_KEY') as Hex),
    now: () => new Date(),
    log: (line) => console.log(line),
  })
}
