import type { Pool } from 'pg'
import { MAX_SLIP_BPS_CAP } from '@ghost/protocol/constants'
import { getKv, setKv } from '@ghost/store/kv'

export type Veto =
  | 'paused'
  | 'invalid_size'
  | 'token_not_allowed'
  | 'over_swap_cap'
  | 'over_daily_cap'
  | 'slippage_too_high'

export type SwapInput = {
  tokenIn: string
  tokenOut: string
  sizeUsd: number
  maxSlipBps: number
  dailySpentCents: number
  paused: boolean
  maxSwapUsd: number
  maxDailyUsd: number
}

export type Check = { allow: true } | { allow: false; reason: Veto }

export function checkSwap(input: SwapInput): Check {
  const { tokenIn, tokenOut, sizeUsd, maxSlipBps, dailySpentCents, paused, maxSwapUsd, maxDailyUsd } = input
  const sizeCents = Math.round(sizeUsd * 100)
  const pair =
    (tokenIn === 'WETH' && tokenOut === 'USDC') || (tokenIn === 'USDC' && tokenOut === 'WETH')

  if (paused) return veto('paused')
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) return veto('invalid_size')
  if (!pair) return veto('token_not_allowed')
  // Bad limits or totals fail closed: NaN makes every `>` comparison false.
  if (!isLimit(maxSwapUsd) || sizeUsd > maxSwapUsd) return veto('over_swap_cap')
  if (
    !isCents(dailySpentCents) ||
    !isLimit(maxDailyUsd) ||
    dailySpentCents + sizeCents > Math.round(maxDailyUsd * 100)
  ) {
    return veto('over_daily_cap')
  }
  if (!Number.isInteger(maxSlipBps) || maxSlipBps < 0 || maxSlipBps > MAX_SLIP_BPS_CAP) {
    return veto('slippage_too_high')
  }
  return { allow: true }
}

function veto(reason: Veto): Check {
  return { allow: false, reason }
}

function isLimit(value: number): boolean {
  return Number.isFinite(value) && value >= 0
}

function isCents(value: unknown): value is number {
  return Number.isSafeInteger(value) && (value as number) >= 0
}

export type VetoEvent = { reason: Veto; sizeUsd: number; roundId: string }

export async function enforceSwap(
  input: SwapInput & { roundId: string },
  hooks: { onVeto: (event: VetoEvent) => void | Promise<void> },
): Promise<Check> {
  const { roundId, ...swap } = input
  const result = checkSwap(swap)
  if (!result.allow) await hooks.onVeto({ reason: result.reason, sizeUsd: swap.sizeUsd, roundId })
  return result
}

export function dailyKey(now: Date): string {
  return `spend:${now.toISOString().slice(0, 10)}`
}

function gasKey(now: Date): string {
  return `gas_wei:${now.toISOString().slice(0, 10)}`
}

export async function readDailySpend(pool: Pool, now: Date): Promise<number> {
  const stored = await getKv<unknown>(pool, dailyKey(now))
  if (stored === null || stored === undefined) return 0
  if (!isCents(stored)) throw new TypeError(`stored daily spend is not a cent count: ${String(stored)}`)
  return stored
}

export async function addDailySpend(pool: Pool, now: Date, sizeUsd: number): Promise<void> {
  if (!Number.isFinite(sizeUsd) || sizeUsd <= 0) throw new RangeError(`spend must be > 0, got ${sizeUsd}`)
  const total = (await readDailySpend(pool, now)) + Math.round(sizeUsd * 100)
  await setKv(pool, dailyKey(now), total)
}

// Stored as a decimal string: wei sums exceed what a JSON number holds exactly.
export async function addGasSpend(pool: Pool, now: Date, gasWei: bigint): Promise<void> {
  if (typeof gasWei !== 'bigint' || gasWei <= 0n) throw new RangeError(`gas must be > 0 wei, got ${gasWei}`)
  const stored = await getKv<string>(pool, gasKey(now))
  await setKv(pool, gasKey(now), (BigInt(stored ?? '0') + gasWei).toString())
}
