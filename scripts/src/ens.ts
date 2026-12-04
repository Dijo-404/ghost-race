import { createPublicClient, createWalletClient, encodePacked, http, isAddress, keccak256, zeroAddress, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { labelhash, namehash } from 'viem/ens'
import { need, opt } from './env.js'

// shortcut: placeholders until the ENS workshop confirms ENSv2 Sepolia addresses, ABIs and the setText role bit, then a real run fails fast on zeroAddress.
export const ENS_CONTRACTS = { registry: zeroAddress, resolver: zeroAddress } as const

const SET_TEXT_ROLE = 1n

export const registryAbi = [
  { type: 'function', name: 'owner', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }], outputs: [{ name: '', type: 'address' }] },
  {
    type: 'function',
    name: 'setSubnodeOwner',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'label', type: 'bytes32' },
      { name: 'owner', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bytes32' }],
  },
  {
    type: 'function',
    name: 'setResolver',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'resolver', type: 'address' },
    ],
    outputs: [],
  },
  { type: 'function', name: 'resolver', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }], outputs: [{ name: '', type: 'address' }] },
] as const

export const resolverAbi = [
  { type: 'function', name: 'addr', stateMutability: 'view', inputs: [{ name: 'node', type: 'bytes32' }], outputs: [{ name: '', type: 'address' }] },
  {
    type: 'function',
    name: 'setAddr',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'a', type: 'address' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'text',
    stateMutability: 'view',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'key', type: 'string' },
    ],
    outputs: [{ name: '', type: 'string' }],
  },
  {
    type: 'function',
    name: 'setText',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'node', type: 'bytes32' },
      { name: 'key', type: 'string' },
      { name: 'value', type: 'string' },
    ],
    outputs: [],
  },
  {
    type: 'function',
    name: 'grantRoles',
    stateMutability: 'nonpayable',
    inputs: [
      { name: 'resource', type: 'bytes32' },
      { name: 'roleBitmap', type: 'uint256' },
      { name: 'account', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
  {
    type: 'function',
    name: 'hasRoles',
    stateMutability: 'view',
    inputs: [
      { name: 'resource', type: 'bytes32' },
      { name: 'roleBitmap', type: 'uint256' },
      { name: 'account', type: 'address' },
    ],
    outputs: [{ name: '', type: 'bool' }],
  },
] as const

export const AGENT_CONTEXT =
  'Race ghost: seals one UP, DOWN or FLAT move per 5-minute ETH/USDC round on Hedera before the round opens, then reveals plan and salt. Players verify it in the browser.'
const RECORD_KEY = 'ghostrace.record'
const HEDERA_ID = /^0\.0\.\d+$/
const ENS_NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/

export type Mechanism = 'per-key' | 'per-type'
export type Grant = { mechanism: 'per-key'; key: string } | { mechanism: 'per-type' }

export type EnsPort = {
  owner(name: string): Promise<string>
  createSubname(parent: string, label: string, owner: string): Promise<void>
  resolverOf(name: string): Promise<string>
  setResolver(name: string): Promise<void>
  addr(name: string): Promise<string>
  setAddr(name: string, addr: string): Promise<void>
  text(name: string, key: string): Promise<string>
  setText(name: string, key: string, value: string): Promise<void>
  hasGrant(name: string, grant: Grant, account: string): Promise<boolean>
  grantSetText(name: string, grant: Grant, account: string): Promise<void>
}

export type Plan = {
  parent: string
  name: string
  ghostAddr: string
  apiUrl: string
  account: string
  topics: { commits: string; rounds: string; ledger: string }
  now: string
}

export function parseMechanism(value: string): Mechanism | 'not-expressible' {
  return value === 'per-key' || value === 'per-type' ? value : 'not-expressible'
}

export function grantFor(mechanism: Mechanism): Grant {
  return mechanism === 'per-key' ? { mechanism, key: RECORD_KEY } : { mechanism }
}

const README: Record<Mechanism, string> = {
  'per-key': 'README: the ghost hot key can call setText on ghostrace.record only. It cannot write addr or any other record.',
  'per-type':
    'README: the ghost hot key can call setText on text records only, so it cannot write addr. ENS scopes this per record type, not per key.',
}

const LABEL = 'moth'

export function buildPlan(env: (name: string) => string, now: Date): Plan {
  const parent = env('ENS_PARENT')
  return {
    parent,
    name: `${LABEL}.${parent}`,
    ghostAddr: env('GHOST_EVM_ADDRESS'),
    apiUrl: env('API_PUBLIC_URL').replace(/\/+$/, ''),
    account: env('GHOST_ACCOUNT_ID'),
    topics: { commits: env('TOPIC_COMMITS'), rounds: env('TOPIC_ROUNDS'), ledger: env('TOPIC_LEDGER') },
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
  if (!ENS_NAME.test(plan.parent)) bad.push('ENS_PARENT must be a lowercase ENS name, for example ghostrace.eth')
  if (!isAddress(plan.ghostAddr)) bad.push('GHOST_EVM_ADDRESS must be a 0x EVM address')
  if (!publicUrlOk(plan.apiUrl)) bad.push('API_PUBLIC_URL must be an https URL on a public host, with no query, fragment or trailing /api')
  if (!HEDERA_ID.test(plan.account)) bad.push('GHOST_ACCOUNT_ID must look like 0.0.N')
  for (const [key, id] of Object.entries(plan.topics)) {
    if (!HEDERA_ID.test(id)) bad.push(`TOPIC_${key.toUpperCase()} must look like 0.0.N`)
  }
  if (bad.length > 0) throw new Error(bad.join('\n'))
}

type Ctx = { plan: Plan; owner: string; hot: string; mechanism: Mechanism }
type Step = {
  name: string
  detail: (plan: Plan, mechanism: Mechanism | 'not-expressible') => string
  run: (port: EnsPort, ctx: Ctx) => Promise<boolean>
}

function textStep(name: string, key: string, value: (plan: Plan) => string): Step {
  return {
    name,
    detail: (plan) => `${key} = ${value(plan)}`,
    run: async (port, { plan }) => {
      const want = value(plan)
      if ((await port.text(plan.name, key)) === want) return false
      await port.setText(plan.name, key, want)
      return true
    },
  }
}

const topicsJson = (plan: Plan) => JSON.stringify({ commits: plan.topics.commits, rounds: plan.topics.rounds, ledger: plan.topics.ledger })
const recordJson = (plan: Plan) => JSON.stringify({ w: 0, l: 0, t: 0, n: 0, brier: null, fortuneHit: '0/0', updated: plan.now })

export const steps: Step[] = [
  {
    name: 'create-subname',
    detail: (plan) => `${plan.name} owned by ENS_OWNER_KEY, resolver set to ENS_CONTRACTS.resolver`,
    run: async (port, { plan, owner }) => {
      let wrote = false
      if ((await port.owner(plan.name)).toLowerCase() !== owner.toLowerCase()) {
        await port.createSubname(plan.parent, LABEL, owner)
        wrote = true
      }
      if ((await port.resolverOf(plan.name)).toLowerCase() !== ENS_CONTRACTS.resolver.toLowerCase()) {
        await port.setResolver(plan.name)
        wrote = true
      }
      return wrote
    },
  },
  {
    name: 'addr',
    detail: (plan) => `addr = ${plan.ghostAddr}`,
    run: async (port, { plan }) => {
      if ((await port.addr(plan.name)).toLowerCase() === plan.ghostAddr.toLowerCase()) return false
      await port.setAddr(plan.name, plan.ghostAddr)
      return true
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
      if ((await port.text(plan.name, RECORD_KEY)) !== '') return false
      await port.setText(plan.name, RECORD_KEY, recordJson(plan))
      return true
    },
  },
  {
    name: 'grant-hot-key',
    detail: (_plan, mechanism) =>
      mechanism === 'not-expressible'
        ? 'blocked: scope=not-expressible, no grant sent'
        : mechanism === 'per-key'
          ? 'hot key gets setText on ghostrace.record only'
          : 'hot key gets setText on text records only',
    run: async (port, { plan, hot, mechanism }) => {
      const grant = grantFor(mechanism)
      if (await port.hasGrant(plan.name, grant, hot)) return false
      await port.grantSetText(plan.name, grant, hot)
      if (!(await port.hasGrant(plan.name, grant, hot))) throw new Error('grant read-back shows no setText role for the hot key')
      return true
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
  const mechanism = parseMechanism(deps.env('ENS_SCOPE_MECHANISM'))
  const env = (name: string): string => {
    const value = deps.env(name)
    if (value !== '') return value
    if (dry) return `<${name}>`
    throw new Error(`Missing ${name}. Set it in the repo-root .env (copy .env.example and fill in the value).`)
  }

  if (dry) {
    const plan = buildPlan(env, deps.now())
    steps.forEach((step, i) => deps.log(`${i + 1}. ${step.name}: ${step.detail(plan, mechanism)}`))
    deps.log(`scope=${mechanism}`)
    return
  }

  if (mechanism === 'not-expressible') {
    deps.log('scope=not-expressible')
    throw new Error('ENS_SCOPE_MECHANISM must be per-key or per-type (from the ENS workshop). Nothing was written or granted.')
  }

  const plan = buildPlan(env, deps.now())
  checkPlan(plan)
  const ctx: Ctx = { plan, owner: deps.keyAddress('ENS_OWNER_KEY'), hot: deps.keyAddress('ENS_HOT_KEY'), mechanism }
  const port = deps.port()

  for (const step of steps) {
    const wrote = await step.run(port, ctx)
    deps.log(`${step.name}: ${wrote ? 'written' : 'skipped'}`)
  }

  deps.log(`read-back ${plan.name}:`)
  const resolver = await port.resolverOf(plan.name)
  if (resolver.toLowerCase() !== ENS_CONTRACTS.resolver.toLowerCase()) {
    throw new Error(`registry resolver for ${plan.name} is ${resolver}, not ENS_CONTRACTS.resolver`)
  }
  deps.log(`  resolver=${resolver}`)
  deps.log(`  addr=${await port.addr(plan.name)}`)
  for (const key of READ_KEYS) deps.log(`  text[${key}]=${await port.text(plan.name, key)}`)
  deps.log(`  hot key setText grant=${await port.hasGrant(plan.name, grantFor(mechanism), ctx.hot)}`)
  deps.log(`scope=${mechanism}`)
  deps.log(README[mechanism])
}

export async function sendAndWait(hash: Promise<Hex>, wait: (tx: Hex) => Promise<{ status: string }>): Promise<void> {
  const tx = await hash
  const receipt = await wait(tx)
  if (receipt.status !== 'success') throw new Error(`transaction ${tx} reverted`)
}

export function viemPort(rpcUrl: string, ownerKey: Hex): EnsPort {
  if (ENS_CONTRACTS.registry === zeroAddress || ENS_CONTRACTS.resolver === zeroAddress) {
    throw new Error('ENS_CONTRACTS still holds placeholder addresses. Set the ENSv2 Sepolia addresses confirmed at the workshop first.')
  }
  const { registry, resolver } = ENS_CONTRACTS
  const transport = http(rpcUrl)
  const pub = createPublicClient({ chain: sepolia, transport })
  const wallet = createWalletClient({ account: privateKeyToAccount(ownerKey), chain: sepolia, transport })
  const send = (hash: Promise<Hex>) => sendAndWait(hash, (tx) => pub.waitForTransactionReceipt({ hash: tx }))
  const resourceOf = (name: string, grant: Grant): Hex =>
    keccak256(encodePacked(['bytes32', 'string'], [namehash(name), grant.mechanism === 'per-key' ? `text:${grant.key}` : 'text']))

  return {
    owner: async (name) => (await pub.readContract({ address: registry, abi: registryAbi, functionName: 'owner', args: [namehash(name)] })).toLowerCase(),
    createSubname: (parent, label, owner) =>
      send(wallet.writeContract({ address: registry, abi: registryAbi, functionName: 'setSubnodeOwner', args: [namehash(parent), labelhash(label), owner as Address] })),
    resolverOf: async (name) =>
      (await pub.readContract({ address: registry, abi: registryAbi, functionName: 'resolver', args: [namehash(name)] })).toLowerCase(),
    setResolver: (name) => send(wallet.writeContract({ address: registry, abi: registryAbi, functionName: 'setResolver', args: [namehash(name), resolver] })),
    addr: (name) => pub.readContract({ address: resolver, abi: resolverAbi, functionName: 'addr', args: [namehash(name)] }),
    setAddr: (name, addr) => send(wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: 'setAddr', args: [namehash(name), addr as Address] })),
    text: (name, key) => pub.readContract({ address: resolver, abi: resolverAbi, functionName: 'text', args: [namehash(name), key] }),
    setText: (name, key, value) => send(wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: 'setText', args: [namehash(name), key, value] })),
    hasGrant: (name, grant, account) =>
      pub.readContract({ address: resolver, abi: resolverAbi, functionName: 'hasRoles', args: [resourceOf(name, grant), SET_TEXT_ROLE, account as Address] }),
    grantSetText: (name, grant, account) =>
      send(wallet.writeContract({ address: resolver, abi: resolverAbi, functionName: 'grantRoles', args: [resourceOf(name, grant), SET_TEXT_ROLE, account as Address] })),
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
