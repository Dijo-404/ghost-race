import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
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

const REVERT_ERRORS = [ExecutionRevertedError, RawContractError, ContractFunctionRevertedError]

function isRevert(error: unknown): boolean {
  return error instanceof BaseError && error.walk((e) => REVERT_ERRORS.some((E) => e instanceof E)) !== null
}

function revertReason(error: unknown): string {
  if (error instanceof BaseError) return error.shortMessage
  return String(error)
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
  const reason = await chain.call({ account, to: resolver, data: addrData }).then(
    () => undefined,
    (error: unknown) => {
      if (!isRevert(error)) throw error
      return revertReason(error)
    },
  )
  if (reason === undefined) throw new Error('payout address changed: scope not enforced')

  const hash = await chain.sendTransaction({ to: resolver, data: addrData, gas: SET_ADDR_GAS })
  const receipt = await chain.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'reverted') {
    throw new Error(`setAddr receipt is ${receipt.status}, expected reverted: ${hash}`)
  }

  deps.log(`setText ${RECORD_KEY} tx: ${textHash}`)
  deps.log(`setAddr tx (reverted): ${hash}`)
  deps.log(`https://sepolia.etherscan.io/tx/${hash}`)
  deps.log(`block: ${receipt.blockNumber}`)
  deps.log(`revert reason: ${reason}`)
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
