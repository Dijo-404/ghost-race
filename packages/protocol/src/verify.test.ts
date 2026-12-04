import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { commitmentOf } from './hash.js'
import { buildVerifyInput, type MirrorMessage } from './mirror.js'
import type { RaceRevealMessage } from './types.js'
import { verifyRound, type RuleName, type RuleResult, type SwapObservation, type VerifyInput, type VerifyReport } from './verify.js'

const fixtures = new URL('../fixtures/', import.meta.url)
const RULES: RuleName[] = [
  'single_commit',
  'commit_before_open',
  'commitment_matches',
  'reveal_after_close',
  'quotes_match_result',
  'swap_matches_plan',
]

interface Scenario {
  file: string
  expect: { ok: boolean; failRule: number | null; reason: string | null }
}
const manifest = JSON.parse(readFileSync(new URL('manifest.json', fixtures), 'utf8')) as Record<string, Scenario>

interface RawTopic {
  messages: { consensus_timestamp: string; message: string; sequence_number: number; topic_id: string }[]
}

function load(name: string): VerifyInput {
  const raw = JSON.parse(readFileSync(new URL(manifest[name]!.file, fixtures), 'utf8')) as Record<
    'commits' | 'rounds',
    RawTopic
  >
  const mirror = (topic: RawTopic): MirrorMessage[] =>
    topic.messages.map((m) => ({
      sequence: m.sequence_number,
      consensusTimestamp: m.consensus_timestamp,
      topicId: m.topic_id,
      body: JSON.parse(Buffer.from(m.message, 'base64').toString('utf8')),
    }))
  const commits = mirror(raw.commits)
  const id = (commits[0]!.body as { id: string }).id
  return buildVerifyInput(commits, mirror(raw.rounds), id)
}

const run = (name: string) => verifyRound(load(name))
const rule = (report: VerifyReport, name: RuleName): RuleResult => report.rules.find((r) => r.rule === name)!
const failing = (report: VerifyReport) => report.rules.filter((r) => !r.ok)

describe('fixture scenarios', () => {
  it.each(Object.keys(manifest))('%s fails exactly the rule the manifest names', async (name) => {
    const report = await run(name)
    const want = manifest[name]!.expect
    expect(report.rules.map((r) => r.rule)).toEqual(RULES)
    expect(report.ok).toBe(want.ok)
    if (want.failRule === null) {
      expect(failing(report)).toEqual([])
      return
    }
    expect(failing(report).map((r) => r.rule)).toEqual([RULES[want.failRule - 1]])
    expect(failing(report)[0]!.reason).toBe(want.reason)
  })
})

describe('valid rounds', () => {
  it('a valid race passes all six rules and skips the swap with swapError in evidence', async () => {
    const report = await run('valid')
    expect(report.ok).toBe(true)
    expect(rule(report, 'swap_matches_plan')).toMatchObject({
      ok: true,
      reason: 'swap_skipped',
      evidence: { swapError: 'fixture_no_swap' },
    })
  })

  it('a valid fortune passes and the price matches the close quote', async () => {
    const report = await run('fortune-valid')
    expect(report.ok).toBe(true)
    expect(rule(report, 'quotes_match_result').evidence.price).toBe('3380.12')
    expect(rule(report, 'swap_matches_plan')).toMatchObject({ ok: true, reason: 'race_only' })
  })
})

describe('rule 1 single commit', () => {
  it('no commit for this ghost and ID is no_commit, and rules 2 to 4 fail the same way', async () => {
    const input = load('valid')
    input.commits = []
    const report = await verifyRound(input)
    expect(report.ok).toBe(false)
    expect(rule(report, 'single_commit')).toMatchObject({ ok: false, reason: 'no_commit' })
    for (const name of ['commit_before_open', 'commitment_matches', 'reveal_after_close'] as const) {
      expect(rule(report, name)).toMatchObject({ ok: false, reason: 'no_commit' })
    }
  })
})

describe('rule 2 commit before opensAt', () => {
  const opensAt = Date.parse('2026-12-05T10:05:00Z') / 1000

  it('a commit at exactly opensAt with zero nanos fails', async () => {
    const input = load('valid')
    input.commits[0]!.ref.consensusTimestamp = `${opensAt}.000000000`
    expect(rule(await verifyRound(input), 'commit_before_open')).toMatchObject({
      ok: false,
      reason: 'commit_after_open',
    })
  })

  it('a commit at (opensAt - 1).999999999 passes', async () => {
    const input = load('valid')
    input.commits[0]!.ref.consensusTimestamp = `${opensAt - 1}.999999999`
    expect(rule(await verifyRound(input), 'commit_before_open')).toMatchObject({ ok: true })
  })

  it('a late commit with a forged opensAt still fails, because the round ID fixes the open time', async () => {
    const input = load('valid')
    input.commits[0] = {
      ref: { ...input.commits[0]!.ref, consensusTimestamp: `${opensAt + 240}.000000000` },
      message: { ...input.commits[0]!.message, opensAt: '2026-12-05T10:09:00Z', closesAt: '2026-12-05T10:13:00Z' },
    }
    expect(rule(await verifyRound(input), 'commit_before_open')).toMatchObject({
      ok: false,
      reason: 'commit_after_open',
      evidence: { limit: '2026-12-05T10:05:00Z' },
    })
  })

  it('a commit whose declared times differ from the round times fails times_mismatch', async () => {
    const input = load('valid')
    input.commits[0]!.message.closesAt = '2026-12-05T10:06:00Z'
    expect(rule(await verifyRound(input), 'commit_before_open')).toMatchObject({ ok: false, reason: 'times_mismatch' })
  })

  it('an opensAt without Z is invalid_input in every time zone', async () => {
    const input = load('valid')
    input.commits[0]!.message.opensAt = '2026-12-05T10:05:00'
    expect(rule(await verifyRound(input), 'commit_before_open')).toMatchObject({
      ok: false,
      reason: 'invalid_input',
    })
  })

  it('a consensus timestamp without nanos is invalid_input', async () => {
    const input = load('valid')
    input.commits[0]!.ref.consensusTimestamp = `${opensAt - 1}`
    expect(rule(await verifyRound(input), 'commit_before_open')).toMatchObject({
      ok: false,
      reason: 'invalid_input',
    })
  })
})

describe('rule 3 salt and commitment', () => {
  it('a salt that is not 64 lowercase hex characters fails salt_format', async () => {
    const input = load('valid')
    input.reveal!.message.salt = input.reveal!.message.salt.toUpperCase()
    expect(rule(await verifyRound(input), 'commitment_matches')).toMatchObject({ ok: false, reason: 'salt_format' })
  })
})

describe('rule 4 reveal after closesAt', () => {
  it('a reveal before the derived close fails even when the commit forges an earlier closesAt', async () => {
    const input = load('valid')
    input.commits[0]!.message.closesAt = '2026-12-05T10:06:00Z'
    input.reveal!.ref.consensusTimestamp = `${Date.parse('2026-12-05T10:07:00Z') / 1000}.000000000`
    expect(rule(await verifyRound(input), 'reveal_after_close')).toMatchObject({
      ok: false,
      reason: 'reveal_before_close',
      evidence: { closesAt: '2026-12-05T10:10:00.000Z' },
    })
  })

  it('a fortune reveal before the committed deadline fails even when the commit forges an earlier closesAt', async () => {
    const input = load('fortune-valid')
    input.commits[0]!.message.closesAt = '2026-12-06T05:00:00Z'
    input.reveal!.ref.consensusTimestamp = `${Date.parse('2026-12-06T06:00:00Z') / 1000}.000000000`
    expect(rule(await verifyRound(input), 'reveal_after_close')).toMatchObject({
      ok: false,
      reason: 'reveal_before_close',
    })
  })

  it('a missing reveal is ok false with reveal_missing on every call', async () => {
    const input = load('missing-reveal')
    for (let call = 0; call < 2; call++) {
      expect(rule(await verifyRound(input), 'reveal_after_close')).toMatchObject({
        ok: false,
        reason: 'reveal_missing',
      })
    }
  })
})

describe('rule 5 quotes and result, race flat band', () => {
  it.each([
    ['10003400000', 3, true, 0.1444],
    ['10003500000', 4, false, 0.3844],
  ])('close amountOut %s gives move %i with flat %s', async (closeOut, move, flat, brier) => {
    const input = load('valid')
    input.quotes.find((q) => q.message.phase === 'open')!.message.amountOut = '10000000000'
    input.quotes.find((q) => q.message.phase === 'close')!.message.amountOut = closeOut
    Object.assign(input.result!.message, { moveBps: move, flat, ghostCorrect: false, brier })
    expect(rule(await verifyRound(input), 'quotes_match_result')).toMatchObject({
      ok: true,
      evidence: { moveBps: move, flat },
    })
  })

  it.each([
    ['ghostDir', { ghostDir: 'UP' }, 'result_mismatch'],
    ['ghostCorrect', { ghostCorrect: false }, 'result_mismatch'],
    ['brier', { brier: 0.9999 }, 'result_mismatch'],
    ['moveBps', { moveBps: -11 }, 'quote_mismatch'],
    ['flat', { flat: true }, 'quote_mismatch'],
  ])('a tampered result.%s fails quotes_match_result with %s', async (_, tamper, reason) => {
    const input = load('valid')
    Object.assign(input.result!.message, tamper)
    expect(rule(await verifyRound(input), 'quotes_match_result')).toMatchObject({ ok: false, reason })
  })

  it('a void result passes with its reason as evidence', async () => {
    const input = load('valid')
    input.result = {
      ref: input.result!.ref,
      message: { v: 1, type: 'result', id: input.id, status: 'void', reason: 'quote_unavailable' },
    }
    expect(rule(await verifyRound(input), 'quotes_match_result')).toMatchObject({
      ok: true,
      evidence: { void: 'quote_unavailable' },
    })
  })

  it('a fortune hit that disagrees with the claim fails', async () => {
    const input = load('fortune-valid')
    Object.assign(input.result!.message, { hit: false })
    expect(rule(await verifyRound(input), 'quotes_match_result')).toMatchObject({
      ok: false,
      reason: 'result_mismatch',
    })
  })
})

describe('rule 6 swap matches plan', () => {
  const swapped = (observed: Partial<SwapObservation> = {}): VerifyInput => {
    const input = load('valid')
    Object.assign(input.reveal!.message, { swapTx: '0xabc', swapError: null })
    input.swap = { hash: '0xabc', found: true, direction: 'DOWN', sizeUsd: 5, ...observed }
    return input
  }
  const sizeAt = (sizeUsd: number) => swapped({ sizeUsd })

  it('an observation that matches the plan passes', async () => {
    expect(rule(await verifyRound(swapped()), 'swap_matches_plan')).toMatchObject({ ok: true, reason: 'ok' })
  })

  it('4.98 of 5 at maxSlipBps 50 passes at 40 bps', async () => {
    const r = rule(await verifyRound(sizeAt(4.98)), 'swap_matches_plan')
    expect(r).toMatchObject({ ok: true, reason: 'ok' })
    expect(r.evidence.slippageBps).toBe(40)
  })

  it('exactly 50 bps passes', async () => {
    const r = rule(await verifyRound(sizeAt(4.975)), 'swap_matches_plan')
    expect(r).toMatchObject({ ok: true, reason: 'ok' })
    expect(r.evidence.slippageBps).toBe(50)
  })

  it('51 bps fails with size mismatch', async () => {
    expect(rule(await verifyRound(sizeAt(4.9745)), 'swap_matches_plan')).toMatchObject({
      ok: false,
      reason: 'swap_size_mismatch',
    })
  })

  it('4.9 of 5 fails', async () => {
    expect(rule(await verifyRound(sizeAt(4.9)), 'swap_matches_plan')).toMatchObject({
      ok: false,
      reason: 'swap_size_mismatch',
    })
  })

  it('a favourable overshoot within the cap passes, beyond the cap fails', async () => {
    expect(rule(await verifyRound(sizeAt(5.02)), 'swap_matches_plan').ok).toBe(true)
    expect(rule(await verifyRound(sizeAt(5.1)), 'swap_matches_plan')).toMatchObject({
      ok: false,
      reason: 'swap_size_mismatch',
    })
  })

  it.each([
    ['wrong direction', { direction: 'UP' as const }],
    ['found false', { found: false }],
    ['size missing', { sizeUsd: null }],
    ['size NaN', { sizeUsd: Number.NaN }],
    ['size infinite', { sizeUsd: Number.POSITIVE_INFINITY }],
    ['different hash', { hash: '0xdef' }],
  ])('%s fails', async (_, observed) => {
    expect(rule(await verifyRound(swapped(observed)), 'swap_matches_plan').ok).toBe(false)
  })

  it('a plan size of 0 fails closed as invalid input', async () => {
    const input = swapped()
    const plan = { ...input.reveal!.message.plan, sizeUsd: 0 }
    input.reveal!.message.plan = plan
    input.commits[0]!.message.commitment = await commitmentOf(plan, (input.reveal!.message as RaceRevealMessage).salt)
    expect(rule(await verifyRound(input), 'swap_matches_plan')).toMatchObject({ ok: false, reason: 'invalid_input' })
  })

  it('a swapTx with no observation fails', async () => {
    const input = swapped()
    input.swap = null
    expect(rule(await verifyRound(input), 'swap_matches_plan')).toMatchObject({ ok: false, reason: 'swap_missing' })
  })
})
