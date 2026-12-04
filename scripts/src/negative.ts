import {
  BaseError,
  ContractFunctionRevertedError,
  createPublicClient,
  createWalletClient,
  encodeFunctionData,
  http,
  type Address,
  type Hex,
  type Transport,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { normalize } from 'viem/ens'
import { COIN_ETH, dnsName, ENS_CONTRACTS, RECORD_KEY, resolverAbi } from './ens.js'
import { need } from './env.js'

const PAYOUT_TARGET = '0x000000000000000000000000000000000000dEaD'
const UNAUTHORISED = 'EACUnauthorizedAccountRoles'
// Fixed limits: no estimateGas on any path, so the reverting setAddress is broadcast instead of refused before sending.
export const SET_TEXT_GAS = 150_000n
export const SET_ADDR_GAS = 100_000n

export type Chain = {
  readText(name: string, key: string): Promise<string | null>
  simulateSetAddr(name: string, payout: Hex, account: Address): Promise<void>
  sendTransaction(args: { to: Address; data: Hex; gas: bigint }): Promise<Hex>
  waitForTransactionReceipt(args: { hash: Hex }): Promise<{ status: 'success' | 'reverted'; blockNumber: bigint }>
}

export type NegativeDeps = {
  hotKey: () => Hex
  ensName: () => string
  chain: (key: Hex) => Chain
  log: (line: string) => void
}

// Accepts only the Enhanced Access Control refusal; any other revert means the scope is not proven.
export function unauthorised(error: unknown): { errorName: string; reason: string } {
  if (!(error instanceof BaseError)) throw error
  const revert = error.walk((e) => e instanceof ContractFunctionRevertedError)
  if (!(revert instanceof ContractFunctionRevertedError)) throw error
  const errorName = revert.data?.errorName
  if (errorName !== UNAUTHORISED) {
    throw new Error(`setAddress simulation reverted with ${errorName ?? 'an unknown error'}, expected ${UNAUTHORISED}: ${revert.shortMessage}`)
  }
  return { errorName, reason: revert.shortMessage }
}

export async function runNegative(deps: NegativeDeps): Promise<void> {
  const key = deps.hotKey()
  const name = deps.ensName()
  const chain = deps.chain(key)
  const account = privateKeyToAccount(key).address
  const resolver = ENS_CONTRACTS.resolver

  const current = (await chain.readText(name, RECORD_KEY)) ?? ''
  const textHash = await chain.sendTransaction({
    to: resolver,
    data: encodeFunctionData({ abi: resolverAbi, functionName: 'setText', args: [dnsName(name), RECORD_KEY, current] }),
    gas: SET_TEXT_GAS,
  })
  const textReceipt = await chain.waitForTransactionReceipt({ hash: textHash })
  if (textReceipt.status !== 'success') {
    throw new Error(`setText ${RECORD_KEY} receipt is ${textReceipt.status}, expected success: ${textHash}`)
  }

  const refusal = await chain.simulateSetAddr(name, PAYOUT_TARGET, account).then(
    () => undefined,
    (error: unknown) => unauthorised(error),
  )
  if (refusal === undefined) throw new Error('payout address changed: scope not enforced')

  const addrData = encodeFunctionData({ abi: resolverAbi, functionName: 'setAddress', args: [dnsName(name), COIN_ETH, PAYOUT_TARGET] })
  const hash = await chain.sendTransaction({ to: resolver, data: addrData, gas: SET_ADDR_GAS })
  const receipt = await chain.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'reverted') {
    throw new Error(`setAddress receipt is ${receipt.status}, expected reverted: ${hash}`)
  }

  deps.log(`setText ${RECORD_KEY} tx: ${textHash}`)
  deps.log(`setAddress tx (reverted): ${hash}`)
  deps.log(`https://sepolia.etherscan.io/tx/${hash}`)
  deps.log(`NEGATIVE_TX_HASH=${hash}`)
  deps.log(`block: ${receipt.blockNumber}`)
  deps.log(`revert error: ${refusal.errorName}`)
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
    readText: (name, k) => pub.getEnsText({ name: normalize(name), key: k }),
    simulateSetAddr: async (name, payout, account) => {
      await pub.simulateContract({
        address: ENS_CONTRACTS.resolver,
        abi: resolverAbi,
        functionName: 'setAddress',
        args: [dnsName(name), COIN_ETH, payout],
        account,
      })
    },
    sendTransaction: (args) => wallet.sendTransaction(args),
    waitForTransactionReceipt: (args) => pub.waitForTransactionReceipt(args),
  }
}

export default async function negative(): Promise<void> {
  await runNegative(negativeDeps(need))
}
