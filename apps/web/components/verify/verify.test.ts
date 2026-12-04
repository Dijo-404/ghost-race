import { describe, expect, it, vi } from 'vitest'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import type { SwapObservation, VerifyInput } from '@ghost/protocol/verify'
import commitAfterOpen from '@ghost/protocol/fixtures/commit-after-open.json'
import fortuneValid from '@ghost/protocol/fixtures/fortune-valid.json'
import missingReveal from '@ghost/protocol/fixtures/missing-reveal.json'
import quoteEdited from '@ghost/protocol/fixtures/quote-edited.json'
import saltChanged from '@ghost/protocol/fixtures/salt-changed.json'
import twoCommits from '@ghost/protocol/fixtures/two-commits.json'
import valid from '@ghost/protocol/fixtures/valid.json'
import { checkRound } from './check'
import { headerOf, buildRows, closesAtMs } from './model'
import { inputOf, loadVerifyInput, type RawFixture } from './input'

const raw = (f: unknown) => f as RawFixture
const HASH = '0x' + 'cd'.repeat(32)
const swapOf = (obs: Partial<SwapObservation> = {}) =>
  vi.fn(async (hash: string): Promise<SwapObservation> => ({
    hash,
    found: true,
    direction: 'DOWN',
    sizeUsd: 5,
    slippageBps: 10,
    ...obs,
  }))

const withSwapTx = (input: VerifyInput, swapTx: string | null): VerifyInput => ({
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

  it.each([
    ['two-commits', twoCommits, 'single_commit'],
    ['commit-after-open', commitAfterOpen, 'commit_before_open'],
    ['salt-changed', saltChanged, 'commitment_matches'],
    ['quote-edited', quoteEdited, 'quotes_match_result'],
  ])('%s turns exactly its own rule red', async (_name, fixture, rule) => {
    const check = await checkRound(inputOf(raw(fixture)), { tamper: false, swapOf: null })
    expect(check.report.rules.filter((r) => !r.ok).map((r) => r.rule)).toEqual([rule])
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
  const grace = REVEAL_GRACE_SECONDS * 1000

  it('shows waiting in neutral one millisecond before the grace ends', async () => {
    const check = await checkRound(input, { tamper: false, swapOf: null })
    const row = buildRows(input, check, closes + grace - 1).find((r) => r.rule === 'reveal_after_close')!
    expect(row.state).toBe('waiting')
    expect(headerOf(buildRows(input, check, closes + grace - 1)).tone).toBe('neutral')
  })

  it('turns red with reveal_missing at the end of the grace', async () => {
    const check = await checkRound(input, { tamper: false, swapOf: null })
    const row = buildRows(input, check, closes + grace).find((r) => r.rule === 'reveal_after_close')!
    expect(row.state).toBe('fail')
    expect(check.report.rules.find((r) => r.rule === 'reveal_after_close')!.reason).toBe('reveal_missing')
    expect(headerOf(buildRows(input, check, closes + grace))).toEqual({
      tone: 'fail',
      text: 'Verify failed: No reveal within the grace period.',
    })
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

  it('an observed swap in the other direction turns rule 6 red', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: swapOf({ direction: 'UP' }) })
    const rule = check.report.rules.find((r) => r.rule === 'swap_matches_plan')!
    expect(rule.reason).toBe('swap_direction_mismatch')
  })

  it('a missing RPC shows waiting with the RPC note and no red', async () => {
    const input = withSwapTx(inputOf(raw(valid)), HASH)
    const check = await checkRound(input, { tamper: false, swapOf: null })
    expect(check.swapNote).toBe('rpc_missing')
    const row = buildRows(input, check, 0).find((r) => r.rule === 'swap_matches_plan')!
    expect(row.state).toBe('waiting')
    expect(row.reason).toBe('Sepolia RPC not set.')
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

describe('loadVerifyInput', () => {
  it('loads a shown round by its ID and rejects an unknown one', async () => {
    const input = await loadVerifyInput(inputOf(raw(valid)).id)
    expect(input.id).toBe(inputOf(raw(valid)).id)
    await expect(loadVerifyInput('r-1999-01-01T00:00Z')).rejects.toThrow('No round data')
  })
})
