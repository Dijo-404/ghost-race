import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  decodeErrorResult,
  encodeFunctionData,
  ExecutionRevertedError,
  http,
  RawContractError,
  type Address,
  type Hex,
  type Transport,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { namehash } from 'viem/ens'
import { ENS_CONTRACTS, resolverAbi } from './ens.js'
import { need } from './env.js'

const RECORD_KEY = 'ghostrace.record'
const PAYOUT_TARGET = '0x000000000000000000000000000000000000dEaD'
// Fixed limits: no estimateGas call on any path, and the reverting setAddr is not refused before broadcast.
export const SET_TEXT_GAS = 100_000n
export const SET_ADDR_GAS = 100_000n

export type Chain = {
  readContract(args: { address: Address; abi: typeof resolverAbi; functionName: 'text'; args: readonly [Hex, string] }): Promise<string>
  call(args: { account: Address; to: Address; data: Hex }): Promise<unknown>
  sendTransaction(args: { to: Address; data: Hex; gas: bigint }): Promise<Hex>
  waitForTransactionReceipt(args: { hash: Hex }): Promise<{ status: 'success' | 'reverted'; blockNumber: bigint }>
}

export type NegativeDeps = {
  hotKey: () => Hex
  ensName: () => string
  chain: (key: Hex) => Chain
  log: (line: string) => void
}

// shortcut: the unauthorised error name and signature are the ENSv2 EnhancedAccessControl guess, unconfirmed until the ENS workshop; confirm before the Sepolia run.
export const UNAUTHORISED_ABI = [
  {
    type: 'error',
    name: 'EACUnauthorizedAccess',
    inputs: [
      { name: 'resource', type: 'bytes32' },
      { name: 'account', type: 'address' },
    ],
  },
] as const

const REVERT_ERRORS = [ExecutionRevertedError, RawContractError, ContractFunctionRevertedError]

function isRevert(error: unknown): boolean {
  return error instanceof BaseError && error.walk((e) => REVERT_ERRORS.some((E) => e instanceof E)) !== null
}

function rawData(e: unknown): Hex | undefined {
  const data = (e as { data?: unknown }).data
  const hex = typeof data === 'string' ? data : (data as { data?: unknown } | undefined)?.data
  return typeof hex === 'string' && /^0x[0-9a-fA-F]*$/.test(hex) ? (hex as Hex) : undefined
}

function revertData(error: unknown): Hex | undefined {
  if (!(error instanceof BaseError)) return undefined
  const hit = error.walk((e) => rawData(e) !== undefined)
  return hit === null ? undefined : rawData(hit)
}

function revertReason(error: unknown): string {
  if (error instanceof BaseError) return error.shortMessage
  return String(error)
}

// decodeErrorResult also accepts built-in Error(string) payloads, so the caller compares the name.
function decodedName(data: Hex): string | undefined {
  try {
    return decodeErrorResult({ abi: UNAUTHORISED_ABI, data }).errorName
  } catch {
    return undefined
  }
}

// Refuses any revert that is not the expected unauthorised error: a missing setAddr selector or a different error is not evidence of scope.
export function unauthorised(error: unknown): { data: Hex; name: string; reason: string } {
  const reason = revertReason(error)
  const data = revertData(error)
  if (data === undefined) throw new Error(`setAddr simulation reverted without revert data, expected EACUnauthorizedAccess: ${reason}`)
  const name = decodedName(data)
  if (name !== UNAUTHORISED_ABI[0].name) {
    throw new Error(`setAddr simulation reverted with ${data}, not the expected EACUnauthorizedAccess error: ${reason}`)
  }
  return { data, name, reason }
}

export async function runNegative(deps: NegativeDeps): Promise<void> {
  const key = deps.hotKey()
  const node = namehash(deps.ensName())
  const chain = deps.chain(key)
  const account = privateKeyToAccount(key).address
  const resolver = ENS_CONTRACTS.resolver

  const current = await chain.readContract({ address: resolver, abi: resolverAbi, functionName: 'text', args: [node, RECORD_KEY] })
  const textHash = await chain.sendTransaction({
    to: resolver,
    data: encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [node, RECORD_KEY, current] }),
    gas: SET_TEXT_GAS,
  })
  const textReceipt = await chain.waitForTransactionReceipt({ hash: textHash })
  if (textReceipt.status !== 'success') {
    throw new Error(`setText ${RECORD_KEY} receipt is ${textReceipt.status}, expected success: ${textHash}`)
  }

  const addrData = encodeFunctionData({ abi: resolverAbi, functionName: 'setAddr', args: [node, PAYOUT_TARGET] })
  const refusal = await chain.call({ account, to: resolver, data: addrData }).then(
    () => undefined,
    (error: unknown) => {
      if (!isRevert(error)) throw error
      return unauthorised(error)
    },
  )
  if (refusal === undefined) throw new Error('payout address changed: scope not enforced')

  const hash = await chain.sendTransaction({ to: resolver, data: addrData, gas: SET_ADDR_GAS })
  const receipt = await chain.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'reverted') {
    throw new Error(`setAddr receipt is ${receipt.status}, expected reverted: ${hash}`)
  }

  deps.log(`setText ${RECORD_KEY} tx: ${textHash}`)
  deps.log(`setAddr tx (reverted): ${hash}`)
  deps.log(`https://sepolia.etherscan.io/tx/${hash}`)
  deps.log(`block: ${receipt.blockNumber}`)
  deps.log(`revert data: ${refusal.data}`)
  deps.log(`revert error: ${refusal.name}`)
  deps.log(`revert reason: ${refusal.reason}`)
  deps.log('README:')
  deps.log(`  Failed setAddr (ghost hot key, reverted): ${hash}`)
}

export function negativeDeps(read: (name: string) => string): NegativeDeps {
  return {
    hotKey: () => read('ENS_HOT_KEY') as Hex,
    ensName: () => read('ENS_NAME'),
    chain: (key) => viemChain(http(read('SEPOLIA_RPC_URL')), key),
    log: (line) => console.log(line),
  }
}

export function viemChain(transport: Transport, key: Hex): Chain {
  const pub = createPublicClient({ chain: sepolia, transport })
  const wallet = createWalletClient({ account: privateKeyToAccount(key), chain: sepolia, transport })
  return {
    readContract: (args) => pub.readContract(args),
    call: (args) => pub.call(args),
    sendTransaction: (args) => wallet.sendTransaction(args),
    waitForTransactionReceipt: (args) => pub.waitForTransactionReceipt(args),
  }
}

export default async function negative(): Promise<void> {
  await runNegative(negativeDeps(need))
}
