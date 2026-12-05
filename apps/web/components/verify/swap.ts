// Rule 6 evidence from the Sepolia receipt: swap direction and size for the ghost wallet.
import { createPublicClient, http, TransactionReceiptNotFoundError } from 'viem'
import { sepolia } from 'viem/chains'
import type { SwapObservation } from '@ghost/protocol/verify'
import { resolveAddress } from '../../lib/ens'
import { env } from '../../lib/env'
import type { SwapNote, SwapOf } from './check'

type ReceiptClient = {
  getTransactionReceipt(args: { hash: `0x${string}` }): Promise<Receipt>
}

type Log = { address: string; topics: string[]; data: string }
type Receipt = { status: 'success' | 'reverted'; logs: Log[] }

// Sepolia token addresses, as in services/settlement/src/uniswap.ts.
const WETH = '0xfff9976782d46cc05630d1f6ebab18b2324d6b14'
const USDC = '0x1c7d4b196cb0c7b01d743fbc6116a902379c7238'
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const HASH = /^0x[0-9a-fA-F]{64}$/
const ADDRESS = /^0x[0-9a-fA-F]{40}$/

type Transfer = { token: string; from: string; to: string; value: bigint }

function transfersOf(logs: Log[]): Transfer[] {
  return logs
    .filter((l) => l.topics[0] === TRANSFER && l.topics.length === 3)
    .map((l) => ({
      token: l.address.toLowerCase(),
      from: '0x' + l.topics[1]!.slice(-40).toLowerCase(),
      to: '0x' + l.topics[2]!.slice(-40).toLowerCase(),
      value: BigInt(l.data),
    }))
}

export function sepoliaClient(rpcUrl: string): ReceiptClient {
  return createPublicClient({ chain: sepolia, transport: http(rpcUrl) }) as unknown as ReceiptClient
}

// `mined` is false only when the RPC has no receipt yet, the one answer that can change later.
export type SwapRead = { observation: SwapObservation; mined: boolean }

// The wallet must be a hex address: Transfer topics carry addresses, never ENS names.
export async function readSwap(
  hash: string,
  wallet: string,
  client: ReceiptClient = sepoliaClient(env.sepoliaRpcUrl),
): Promise<SwapRead> {
  if (!HASH.test(hash)) throw new TypeError(`not a transaction hash: ${hash}`)
  if (!ADDRESS.test(wallet)) throw new TypeError(`not an address: ${wallet}`)
  const addr = wallet.toLowerCase()
  let receipt: Receipt
  try {
    receipt = await client.getTransactionReceipt({ hash: hash as `0x${string}` })
  } catch (err) {
    if (err instanceof TransactionReceiptNotFoundError) {
      return { observation: { hash, found: false, direction: null, sizeUsd: null }, mined: false }
    }
    throw err
  }
  const found = receipt.status === 'success'
  const transfers = transfersOf(receipt.logs)
  const weth = transfers.find((t) => t.token === WETH && (t.from === addr || t.to === addr))
  const direction = weth ? (weth.to === addr ? 'UP' : 'DOWN') : null
  // The USD size is the USDC the ghost spent on UP and the USDC it received on DOWN.
  const usdc = transfers.find((t) => t.token === USDC && (direction === 'UP' ? t.from === addr : t.to === addr))
  const sizeUsd = usdc ? Number(usdc.value) / 1e6 : null
  return {
    observation: { hash, found, direction: found ? direction : null, sizeUsd: found ? sizeUsd : null },
    mined: true,
  }
}

export async function buildSwapObservation(hash: string, wallet: string, client?: ReceiptClient): Promise<SwapObservation> {
  return (await readSwap(hash, wallet, client)).observation
}

export type SwapLookup = { swapOf: SwapOf | null; missing: Exclude<SwapNote, null> }

// Resolves the ghost's ENS name to its address once; a name with no address leaves rule 6 waiting.
export async function swapLookup(
  ghost: string,
  deps: {
    rpcUrl?: string
    resolve?: (name: string) => Promise<string | null>
    client?: ReceiptClient
  } = {},
): Promise<SwapLookup> {
  const rpcUrl = deps.rpcUrl ?? env.sepoliaRpcUrl
  if (!rpcUrl) return { swapOf: null, missing: 'rpc_missing' }
  let wallet: string | null
  try {
    wallet = await (deps.resolve ?? resolveAddress)(ghost)
  } catch {
    return { swapOf: null, missing: 'rpc_error' }
  }
  if (!wallet) return { swapOf: null, missing: 'address_missing' }
  const address = wallet
  const observed = new Map<string, Promise<SwapObservation>>()
  // Rule 6 re-runs on every tamper toggle. Only a receipt not mined yet is re-read: a mined one, reverted or not, is final.
  const swapOf: SwapOf = (hash) => {
    let hit = observed.get(hash)
    if (!hit) {
      const read = readSwap(hash, address, deps.client)
      hit = read.then((r) => r.observation)
      observed.set(hash, hit)
      const forget = () => observed.delete(hash)
      read.then((r) => r.mined || forget(), forget)
    }
    return hit
  }
  return { swapOf, missing: 'rpc_missing' }
}
