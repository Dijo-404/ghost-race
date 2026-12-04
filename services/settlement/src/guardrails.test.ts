import type { Pool } from 'pg'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const kv = vi.hoisted(() => new Map<string, unknown>())

vi.mock('@ghost/store/kv', () => ({
  getKv: async (_pool: unknown, key: string) => (kv.has(key) ? kv.get(key) : null),
  setKv: async (_pool: unknown, key: string, value: unknown) => {
    kv.set(key, value)
  },
}))

import {
  addDailySpend,
  addGasSpend,
  checkSwap,
  dailyKey,
  enforceSwap,
  readDailySpend,
  type SwapInput,
} from './guardrails.js'

const POOL = {} as Pool
const NOON = new Date('2026-12-04T12:00:00Z')
const BASE: SwapInput = {
  tokenIn: 'WETH',
  tokenOut: 'USDC',
  sizeUsd: 5,
  maxSlipBps: 50,
  dailySpentCents: 0,
  paused: false,
  maxSwapUsd: 5,
  maxDailyUsd: 50,
}

beforeEach(() => kv.clear())

describe('checkSwap', () => {
  it('allows a valid swap', () => {
    expect(checkSwap(BASE)).toEqual({ allow: true })
  })

  it('allows the swap cap exactly and vetoes one cent over', () => {
    expect(checkSwap({ ...BASE, sizeUsd: 5 })).toEqual({ allow: true })
    expect(checkSwap({ ...BASE, sizeUsd: 5.01 })).toEqual({ allow: false, reason: 'over_swap_cap' })
  })

  it.each([-5, 0, NaN, Infinity])('rejects size %s as invalid_size', (sizeUsd) => {
    expect(checkSwap({ ...BASE, sizeUsd })).toEqual({ allow: false, reason: 'invalid_size' })
    expect(checkSwap({ ...BASE, sizeUsd, paused: true })).toEqual({ allow: false, reason: 'paused' })
  })

  it('allows a daily total exactly at the cap and vetoes one cent over', () => {
    expect(checkSwap({ ...BASE, dailySpentCents: 4500, sizeUsd: 5 })).toEqual({ allow: true })
    expect(checkSwap({ ...BASE, dailySpentCents: 4501, sizeUsd: 5 })).toEqual({
      allow: false,
      reason: 'over_daily_cap',
    })
  })

  it.each([0, 100])('allows slippage %i', (maxSlipBps) => {
    expect(checkSwap({ ...BASE, maxSlipBps })).toEqual({ allow: true })
  })

  it.each([101, -1, 50.5, NaN])('rejects slippage %s', (maxSlipBps) => {
    expect(checkSwap({ ...BASE, maxSlipBps })).toEqual({ allow: false, reason: 'slippage_too_high' })
  })

  it.each([
    ['WETH', 'WETH'],
    ['WBTC', 'USDC'],
    ['USDC', ''],
  ])('rejects token pair %s/%s', (tokenIn, tokenOut) => {
    expect(checkSwap({ ...BASE, tokenIn, tokenOut })).toEqual({ allow: false, reason: 'token_not_allowed' })
  })

  it('allows the pair in either direction', () => {
    expect(checkSwap({ ...BASE, tokenIn: 'USDC', tokenOut: 'WETH' })).toEqual({ allow: true })
  })

  it('returns paused for every other failing input when paused', () => {
    const bad: Partial<SwapInput>[] = [
      { tokenIn: 'WBTC' },
      { sizeUsd: 6 },
      { dailySpentCents: 5000, sizeUsd: 1 },
      { maxSlipBps: 101 },
    ]
    for (const over of bad) expect(checkSwap({ ...BASE, ...over, paused: true })).toEqual({ allow: false, reason: 'paused' })
  })

  it('reports the first failing check in order', () => {
    expect(checkSwap({ ...BASE, tokenIn: 'WBTC', sizeUsd: 6, maxSlipBps: 200 })).toEqual({
      allow: false,
      reason: 'token_not_allowed',
    })
  })
})

describe('checkSwap with invalid limits or totals', () => {
  it.each([NaN, -1e6, 'abc' as unknown as number, 1.5, Infinity])('vetoes stored daily total %s', (dailySpentCents) => {
    expect(checkSwap({ ...BASE, dailySpentCents, sizeUsd: 5 })).toEqual({ allow: false, reason: 'over_daily_cap' })
  })

  it.each([NaN, -1, Infinity])('vetoes maxDailyUsd %s', (maxDailyUsd) => {
    expect(checkSwap({ ...BASE, maxDailyUsd, sizeUsd: 5 })).toEqual({ allow: false, reason: 'over_daily_cap' })
  })

  it.each([NaN, -1, Infinity])('vetoes maxSwapUsd %s', (maxSwapUsd) => {
    expect(checkSwap({ ...BASE, maxSwapUsd, sizeUsd: 1e6 })).toEqual({ allow: false, reason: 'over_swap_cap' })
  })
})

describe('enforceSwap', () => {
  it('calls onVeto once with the veto and never on allow', async () => {
    const onVeto = vi.fn()
    expect(await enforceSwap({ ...BASE, roundId: 'r1' }, { onVeto })).toEqual({ allow: true })
    expect(onVeto).not.toHaveBeenCalled()

    const result = await enforceSwap({ ...BASE, sizeUsd: 6, roundId: 'r2' }, { onVeto })
    expect(result).toEqual({ allow: false, reason: 'over_swap_cap' })
    expect(onVeto).toHaveBeenCalledExactlyOnceWith({ reason: 'over_swap_cap', sizeUsd: 6, roundId: 'r2' })
  })

  it('resolves only after an async onVeto has finished', async () => {
    let written = false
    const onVeto = async () => {
      await new Promise((done) => setTimeout(done, 10))
      written = true
    }
    await enforceSwap({ ...BASE, sizeUsd: 6, roundId: 'r3' }, { onVeto })
    expect(written).toBe(true)
  })

  it('rejects when onVeto rejects', async () => {
    const onVeto = vi.fn().mockRejectedValue(new Error('hcs down'))
    await expect(enforceSwap({ ...BASE, sizeUsd: 6, roundId: 'r4' }, { onVeto })).rejects.toThrow('hcs down')
  })
})

describe('daily spend', () => {
  it('keys by UTC date and reads 0 when absent', async () => {
    expect(dailyKey(new Date('2026-12-04T23:59:59Z'))).toBe('spend:2026-12-04')
    expect(await readDailySpend(POOL, NOON)).toBe(0)
  })

  it('writes the new day key across UTC midnight and sums adds', async () => {
    await addDailySpend(POOL, new Date('2026-12-04T23:59:00Z'), 1.5)
    await addDailySpend(POOL, new Date('2026-12-04T23:59:30Z'), 2.25)
    await addDailySpend(POOL, new Date('2026-12-05T00:00:01Z'), 3)
    expect(kv.get('spend:2026-12-04')).toBe(375)
    expect(kv.get('spend:2026-12-05')).toBe(300)
  })

  it.each([-5, 0, NaN, Infinity])('rejects spend %s and leaves the total unchanged', async (sizeUsd) => {
    await addDailySpend(POOL, NOON, 2)
    await expect(addDailySpend(POOL, NOON, sizeUsd)).rejects.toThrow(RangeError)
    expect(await readDailySpend(POOL, NOON)).toBe(200)
  })

  it.each([NaN, -1e6, 'abc', '100', 1.5])('throws on stored total %s', async (stored) => {
    kv.set('spend:2026-12-04', stored)
    await expect(readDailySpend(POOL, NOON)).rejects.toThrow(TypeError)
    await expect(addDailySpend(POOL, NOON, 1)).rejects.toThrow(TypeError)
    expect(kv.get('spend:2026-12-04')).toBe(stored)
  })
})

describe('gas spend', () => {
  it('sums wei on one UTC day under gas_wei and leaves the USD total unchanged', async () => {
    await addGasSpend(POOL, NOON, 10n ** 18n)
    await addGasSpend(POOL, NOON, 2n ** 70n)
    expect(kv.get('gas_wei:2026-12-04')).toBe((10n ** 18n + 2n ** 70n).toString())
    expect(kv.has('spend:2026-12-04')).toBe(false)
    expect(await readDailySpend(POOL, NOON)).toBe(0)
  })

  it.each([0n, -1n])('rejects gas %s', async (gasWei) => {
    await expect(addGasSpend(POOL, NOON, gasWei)).rejects.toThrow(RangeError)
    expect(kv.has('gas_wei:2026-12-04')).toBe(false)
  })
})
