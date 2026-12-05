import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import manifest from '@ghost/protocol/fixtures/manifest.json'
import type { RuleName, SwapObservation } from '@ghost/protocol/verify'
import missingReveal from '@ghost/protocol/fixtures/missing-reveal.json'
import valid from '@ghost/protocol/fixtures/valid.json'
import fortuneValid from '@ghost/protocol/fixtures/fortune-valid.json'
import { checkRound } from './check'
import { headerOf, buildRows, closesAtMs, plainReason } from './model'
import { inputOf, type RawFixture } from './input'
import type { SwapRead } from './swap'

const RULE_ORDER: RuleName[] = [
  'single_commit',
  'commit_before_open',
  'commitment_matches',
  'reveal_after_close',
  'quotes_match_result',
  'swap_matches_plan',
]
const fixtureDir = dirname(createRequire(import.meta.url).resolve('@ghost/protocol/fixtures/manifest.json'))
const load = (file: string) => JSON.parse(readFileSync(join(fixtureDir, file), 'utf8')) as RawFixture
const raw = (f: unknown) => f as RawFixture
const GRACE = REVEAL_GRACE_SECONDS * 1000
const HASH = '0x' + 'cd'.repeat(32)
const swapOf = (obs: Partial<SwapObservation> = {}) =>
  vi.fn(async (hash: string): Promise<SwapRead> => ({
    observation: { hash, found: true, direction: 'DOWN', sizeUsd: 5, ...obs },
    mined: true,
  }))

const withSwapTx = (input: ReturnType<typeof inputOf>, swapTx: string | null) => ({
  ...input,
  reveal: input.reveal && { ...input.reveal, message: { ...input.reveal.message, swapTx } as never },
})

describe('fixture inputs', () => {
  it('a good race round passes all six rules', async () => {
    const check = await checkRound(inputOf(raw(valid)), { tamper: false, swapOf: null })
    expect(check.report.ok).toBe(true)
    expect(check.report.rules).toHaveLength(6)
    expect(check.report.rules.every((r) => r.ok)).toBe(true)
  })

  it('a good fortune round passes and shows five rows', async () => {
    const input = inputOf(raw(fortuneValid))
    const check = await checkRound(input, { tamper: false, swapOf: null })
    expect(check.report.ok).toBe(true)
    expect(buildRows(input, check, 0)).toHaveLength(5)
  })
})

describe('manifest fixtures turn their own row red', () => {
  it.each(Object.entries(manifest))('%s', async (_name, { file, expect: want }) => {
    const input = inputOf(load(file))
    const check = await checkRound(input, { tamper: false, swapOf: null })
    expect(check.report.ok).toBe(want.ok)
    // Past the reveal grace, a missing reveal is red rather than waiting.
    const rows = buildRows(input, check, closesAtMs(input)! + GRACE)
    const failing = rows.filter((r) => r.state === 'fail')
    if (want.failRule === null) {
      expect(failing).toEqual([])
      return
    }
    const rule = RULE_ORDER[want.failRule - 1]!
    const result = check.report.rules.find((r) => r.rule === rule)!
    expect(result.reason).toBe(want.reason)
    expect(failing.map((r) => r.rule)).toEqual([rule])
    expect(failing[0]!.reason).toBe(plainReason(result))
  })
})

describe('tamper test', () => {
  it('turns commitment_matches red with the commitment reason', async () => {
    const input = inputOf(raw(valid))
    const check = await checkRound(input, { tamper: true, swapOf: null })
    const red = check.report.rules.filter((r) => !r.ok)
    expect(red.map((r) => r.rule)).toEqual(['commitment_matches'])
    expect(red[0]!.reason).toBe('commitment_mismatch')
    expect(headerOf(buildRows(input, check, 0))).toEqual({
      tone: 'fail',
      text: 'Verify failed: Commitment does not match the revealed plan and salt.',
    })
  })

  it('leaves the swap row unchecked, not green, when the plan is unproven', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: true, swapOf: swapOf() })
    const row = buildRows(input, check, 0).find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('unchecked')
    expect(row.reason).toBe('Not checked: no proven reveal.')
  })

  it('leaves the stored input unchanged', async () => {
    const input = inputOf(raw(valid))
    const before = JSON.stringify(input)
    await checkRound(input, { tamper: true, swapOf: null })
    expect(JSON.stringify(input)).toBe(before)
  })
})

describe('reveal grace', () => {
  const input = inputOf(raw(missingReveal))
  const closes = closesAtMs(input)!

  it('shows waiting in neutral one millisecond before the grace ends', async () => {
    const check = await checkRound(input, { tamper: false, swapOf: null })
    const row = buildRows(input, check, closes + GRACE - 1).find((r) => r.rule === 'reveal_after_close')!
    expect(row.state).toBe('waiting')
    expect(headerOf(buildRows(input, check, closes + GRACE - 1)).tone).toBe('neutral')
  })

  it('turns red with reveal_missing at the end of the grace', async () => {
    const check = await checkRound(input, { tamper: false, swapOf: null })
    const row = buildRows(input, check, closes + GRACE).find((r) => r.rule === 'reveal_after_close')!
    expect(row.state).toBe('fail')
    expect(check.report.rules.find((r) => r.rule === 'reveal_after_close')!.reason).toBe('reveal_missing')
    expect(headerOf(buildRows(input, check, closes + GRACE))).toEqual({
      tone: 'fail',
      text: 'Verify failed: No reveal within the grace period.',
    })
  })

  it('shows the commitment row as unchecked, never green, when nothing was revealed', async () => {
    const check = await checkRound(input, { tamper: false, swapOf: null })
    const row = buildRows(input, check, closes).find((r) => r.rule === 'commitment_matches')!
    expect(row.state).toBe('unchecked')
    expect(row.reason).toBe('Not checked: no proven reveal.')
  })
})

describe('rule 6 swap', () => {
  it('a null swapTx gives ok with swap_skipped and makes no RPC call', async () => {
    const input = withSwapTx(inputOf(raw(valid)), null)
    const spy = swapOf()
    const check = await checkRound(input, { tamper: false, swapOf: spy })
    const rule = check.report.rules.find((r) => r.rule === 'swap_matches_plan')!
    expect(rule).toMatchObject({ ok: true, reason: 'swap_skipped' })
    expect(spy).not.toHaveBeenCalled()
  })

  it('a matching observed swap passes', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const spy = swapOf()
    const check = await checkRound(input, { tamper: false, swapOf: spy })
    expect(spy).toHaveBeenCalledWith(HASH)
    expect(check.report.rules.find((r) => r.rule === 'swap_matches_plan')!.ok).toBe(true)
  })

  it('an observed swap in the other direction turns rule 6 red in the row', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: swapOf({ direction: 'UP' }) })
    const rule = check.report.rules.find((r) => r.rule === 'swap_matches_plan')!
    expect(rule.reason).toBe('swap_direction_mismatch')
    const row = buildRows(input, check, 0).find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('fail')
  })

  it('a receipt with 4.98 USDC of a 5 USDC plan is green and states the bps', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: swapOf({ sizeUsd: 4.98 }) })
    const rows = buildRows(input, check, 0)
    const row = rows.find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('ok')
    expect(row.reason).toBe('Swap received 4.98 USDC for a planned 5 USDC: 40 bps off, cap 50 bps.')
    expect(headerOf(rows)).toEqual({ tone: 'ok', text: 'Verified: all checks pass' })
  })

  it('a receipt with 4.9 USDC of a 5 USDC plan is red and states the bps', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: swapOf({ sizeUsd: 4.9 }) })
    const rows = buildRows(input, check, 0)
    const row = rows.find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('fail')
    expect(row.reason).toBe('Swap received 4.9 USDC for a planned 5 USDC: 200 bps off, cap 50 bps.')
    expect(headerOf(rows).tone).toBe('fail')
  })

  it('a missing RPC shows waiting with the RPC note and no red', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: null })
    expect(check.swapNote).toBe('rpc_missing')
    const row = buildRows(input, check, 0).find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('waiting')
    expect(row.reason).toBe('Sepolia RPC not set.')
  })

  it('a ghost with no ENS address shows waiting with the address note', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: null, missing: 'address_missing' })
    const row = buildRows(input, check, 0).find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('waiting')
    expect(row.reason).toBe('The ghost name has no address on ENS.')
  })

  it('an RPC error is waiting, not a fake swap result', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const failing = vi.fn(async () => {
      throw new Error('timeout')
    })
    const check = await checkRound(input, { tamper: false, swapOf: failing })
    expect(check.swapNote).toBe('rpc_error')
    expect(buildRows(input, check, 0).find((r) => r.rule === 'swap_matches_plan')!.state).toBe('waiting')
  })
})
