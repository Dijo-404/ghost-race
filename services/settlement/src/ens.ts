import { namehash, normalize } from 'viem/ens'
import { zeroAddress, type Account, type Chain, type PublicClient, type Transport, type WalletClient } from 'viem'

export const RECORD_KEY = 'ghostrace.record'

const SET_TEXT_ABI = [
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
] as const

export type RecordCounts = { w: number; l: number; t: number; n: number; brier: number | null }
export type Fortune = { hit: number; n: number }

export function buildRecordValue({
  record,
  fortune,
  updated,
}: {
  record: RecordCounts
  fortune: Fortune
  updated: string
}): string {
  const brier = record.brier === null ? null : Math.round(record.brier * 1000) / 1000
  return JSON.stringify({
    w: record.w,
    l: record.l,
    t: record.t,
    n: record.n,
    brier,
    fortuneHit: `${fortune.hit}/${fortune.n}`,
    updated,
  })
}

export async function writeRecord({
  walletClient,
  publicClient,
  name,
  value,
}: {
  walletClient: WalletClient<Transport, Chain, Account>
  publicClient: PublicClient
  name: string
  value: string
}): Promise<`0x${string}`> {
  const ensName = normalize(name)
  const resolver = await publicClient.getEnsResolver({ name: ensName })
  if (!resolver || resolver === zeroAddress) throw new Error(`no resolver for ${ensName}`)
  const hash = await walletClient.writeContract({
    account: walletClient.account,
    chain: walletClient.chain,
    address: resolver,
    abi: SET_TEXT_ABI,
    functionName: 'setText',
    args: [namehash(ensName), RECORD_KEY, value],
  })
  const receipt = await publicClient.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`setText reverted: ${hash}`)
  return hash
}
