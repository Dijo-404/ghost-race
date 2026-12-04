import { toHex, zeroAddress, type Account, type Chain, type PublicClient, type Transport, type WalletClient } from 'viem'
import { normalize, packetToBytes } from 'viem/ens'

export const RECORD_KEY = 'ghostrace.record'

export const SET_TEXT_ABI = [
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
] as const

export type RecordCounts = { w: number; l: number; t: number; n: number; brier: number | null }
export type Fortune = { hit: number; n: number }

const RECORD_KEYS = ['w', 'l', 't', 'n', 'brier', 'fortuneHit', 'updated']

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

// Checks the record shape from docs/contracts/api.md before any RPC: a bad value must never reach the resolver.
export function assertRecordValue(value: string): void {
  let parsed: Record<string, unknown>
  try {
    parsed = JSON.parse(value) as Record<string, unknown>
  } catch {
    throw new Error('ghostrace.record value is not JSON')
  }
  const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0
  const ok =
    Object.keys(parsed).join(',') === RECORD_KEYS.join(',') &&
    isCount(parsed.w) &&
    isCount(parsed.l) &&
    isCount(parsed.t) &&
    isCount(parsed.n) &&
    (parsed.brier === null || (typeof parsed.brier === 'number' && Number.isFinite(parsed.brier))) &&
    typeof parsed.fortuneHit === 'string' &&
    /^\d+\/\d+$/.test(parsed.fortuneHit) &&
    typeof parsed.updated === 'string' &&
    JSON.stringify(parsed) === value
  if (!ok) throw new Error('ghostrace.record value does not match the record shape')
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
  assertRecordValue(value)
  const ensName = normalize(name)
  const resolver = await publicClient.getEnsResolver({ name: ensName })
  if (!resolver || resolver === zeroAddress) throw new Error(`no resolver for ${ensName}`)
  const hash = await walletClient.writeContract({
    account: walletClient.account,
    chain: walletClient.chain,
    address: resolver,
    abi: SET_TEXT_ABI,
    functionName: 'setText',
    args: [toHex(packetToBytes(ensName)), RECORD_KEY, value],
  })
  const receipt = await publicClient.waitForTransactionReceipt({ hash })
  if (receipt.status !== 'success') throw new Error(`setText reverted: ${hash}`)
  return hash
}
