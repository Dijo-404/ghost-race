import { ROUND_SECONDS } from './constants.js'
import { commitmentOf } from './hash.js'
import { brierScore, evaluateClaim, isFlat, moveBps, priceOf, sideCorrect } from './score.js'
import type {
  CommitMessage,
  Dir,
  FortunePlan,
  GameId,
  HcsRef,
  QuoteMessage,
  RacePlan,
  RaceRevealMessage,
  ResultMessage,
  RevealMessage,
} from './types.js'

export interface ConsensusMessage<T> {
  message: T
  ref: HcsRef
}

export type RuleName =
  | 'single_commit'
  | 'commit_before_open'
  | 'commitment_matches'
  | 'reveal_after_close'
  | 'quotes_match_result'
  | 'swap_matches_plan'

export type Evidence = Record<string, unknown>

export interface RuleResult {
  rule: RuleName
  ok: boolean
  reason: string
  evidence: Evidence
}

export interface SwapObservation {
  hash: string
  found: boolean
  direction: Dir | null
  sizeUsd: number | null
}

export interface VerifyInput {
  id: GameId
  ghost: string
  commits: ConsensusMessage<CommitMessage>[]
  reveal: ConsensusMessage<RevealMessage> | null
  quotes: ConsensusMessage<QuoteMessage>[]
  result: ConsensusMessage<ResultMessage> | null
  swap: SwapObservation | null
}

export interface VerifyReport {
  id: GameId
  ok: boolean
  rules: RuleResult[]
}

const SALT = /^[0-9a-f]{64}$/
const CONSENSUS = /^(\d+)\.(\d{9})$/
const RACE_ID = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/

function consensusNs(ts: string): bigint {
  const m = CONSENSUS.exec(ts)
  if (!m) throw new Error(`bad consensus timestamp: ${ts}`)
  return BigInt(m[1]!) * 1_000_000_000n + BigInt(m[2]!)
}

function epochMs(iso: string): number {
  const ms = ISO.test(iso) ? Date.parse(iso) : NaN
  if (Number.isNaN(ms)) throw new Error(`bad ISO time: ${iso}`)
  return ms
}

function isoNs(iso: string): bigint {
  return BigInt(epochMs(iso)) * 1_000_000n
}

// Race times come from the round ID, which the ghost cannot forge; fortune close comes from the proven plan.
function windowOf(id: string, race: boolean, commit: CommitMessage, verified: ConsensusMessage<RevealMessage> | null) {
  if (race) {
    const m = RACE_ID.exec(id)
    if (!m) throw new Error(`bad race id: ${id}`)
    const opensAt = `${m[1]}:00Z`
    return { opensAt, closesAt: new Date(epochMs(opensAt) + ROUND_SECONDS * 1000).toISOString() }
  }
  const deadline = verified ? (verified.message.plan as FortunePlan).deadline : commit.closesAt
  return { opensAt: commit.opensAt, closesAt: deadline }
}

const pass = (rule: RuleName, evidence: Evidence = {}, reason = 'ok'): RuleResult => ({
  rule,
  ok: true,
  reason,
  evidence,
})

const fail = (rule: RuleName, reason: string, evidence: Evidence = {}): RuleResult => ({
  rule,
  ok: false,
  reason,
  evidence,
})

async function guard(rule: RuleName, check: () => RuleResult | Promise<RuleResult>): Promise<RuleResult> {
  try {
    return await check()
  } catch (err) {
    return fail(rule, 'invalid_input', { error: String(err) })
  }
}

function singleCommit(commits: ConsensusMessage<CommitMessage>[]): RuleResult {
  const evidence = { count: commits.length, sequences: commits.map((c) => c.ref.sequence) }
  if (commits.length === 1) return pass('single_commit', evidence)
  return fail('single_commit', commits.length === 0 ? 'no_commit' : 'duplicate_commit', evidence)
}

function commitBeforeOpen(
  id: string,
  race: boolean,
  commit: ConsensusMessage<CommitMessage> | undefined,
  verified: ConsensusMessage<RevealMessage> | null,
): RuleResult {
  const rule = 'commit_before_open'
  if (!commit) return fail(rule, 'no_commit')
  const times = windowOf(id, race, commit.message, verified)
  const limit = race ? times.opensAt : times.closesAt
  const evidence = { consensus: commit.ref.consensusTimestamp, limit }
  if (consensusNs(commit.ref.consensusTimestamp) >= isoNs(limit))
    return fail(rule, race ? 'commit_after_open' : 'commit_after_close', evidence)
  const declared = { opensAt: commit.message.opensAt, closesAt: commit.message.closesAt }
  if (isoNs(declared.opensAt) !== isoNs(times.opensAt) || isoNs(declared.closesAt) !== isoNs(times.closesAt))
    return fail(rule, 'times_mismatch', { ...evidence, declared, expected: times })
  return pass(rule, evidence)
}

async function commitmentMatches(
  commit: ConsensusMessage<CommitMessage> | undefined,
  reveal: ConsensusMessage<RevealMessage> | null,
): Promise<RuleResult> {
  const rule = 'commitment_matches'
  if (!commit) return fail(rule, 'no_commit')
  if (!reveal) return pass(rule, { checked: false }, 'not_revealed')
  const { plan, salt } = reveal.message
  if (!SALT.test(salt)) return fail(rule, 'salt_format')
  const computed = await commitmentOf(plan, salt)
  const evidence = { commitment: commit.message.commitment, computed }
  return computed === commit.message.commitment ? pass(rule, evidence) : fail(rule, 'commitment_mismatch', evidence)
}

function revealAfterClose(
  id: string,
  race: boolean,
  commit: ConsensusMessage<CommitMessage> | undefined,
  reveal: ConsensusMessage<RevealMessage> | null,
  verified: ConsensusMessage<RevealMessage> | null,
): RuleResult {
  const rule = 'reveal_after_close'
  if (!commit) return fail(rule, 'no_commit')
  if (!reveal) return fail(rule, 'reveal_missing')
  const { closesAt } = windowOf(id, race, commit.message, verified)
  const evidence = { consensus: reveal.ref.consensusTimestamp, closesAt }
  if (consensusNs(reveal.ref.consensusTimestamp) > isoNs(closesAt)) return pass(rule, evidence)
  return fail(rule, 'reveal_before_close', evidence)
}

function quotesMatchResult(
  input: VerifyInput,
  race: boolean,
  reveal: ConsensusMessage<RevealMessage> | null,
): RuleResult {
  const rule = 'quotes_match_result'
  if (!input.result) return fail(rule, 'no_result')
  const result = input.result.message
  if (result.status === 'void') return pass(rule, { void: result.reason })

  const quoteOf = (phase: QuoteMessage['phase']) => input.quotes.find((q) => q.message.phase === phase)?.message
  const close = quoteOf('close')
  if (!close) return fail(rule, 'quote_missing', { phase: 'close' })
  const closePrice = priceOf(close.amountIn, close.amountOut)

  if (race) {
    const open = quoteOf('open')
    if (!open) return fail(rule, 'quote_missing', { phase: 'open' })
    if (!('moveBps' in result)) return fail(rule, 'result_mismatch', { expected: 'race result' })
    const move = moveBps(priceOf(open.amountIn, open.amountOut), closePrice)
    const evidence: Evidence = {
      moveBps: move,
      flat: isFlat(move),
      shown: { moveBps: result.moveBps, flat: result.flat },
    }
    if (result.moveBps !== move || result.flat !== isFlat(move)) return fail(rule, 'quote_mismatch', evidence)
    if (!reveal) return pass(rule, { ...evidence, ghost: 'not_revealed' })
    const { dir, pUp } = reveal.message.plan as RacePlan
    const correct = sideCorrect(dir, move)
    const brier = Number(brierScore(pUp, move).toFixed(4))
    const ghostEvidence = { ...evidence, ghostDir: dir, ghostCorrect: correct, brier }
    const ghostMatches = result.ghostDir === dir && result.ghostCorrect === correct && result.brier === brier
    return ghostMatches ? pass(rule, ghostEvidence) : fail(rule, 'result_mismatch', ghostEvidence)
  }

  if (!('hit' in result)) return fail(rule, 'result_mismatch', { expected: 'fortune result' })
  const evidence: Evidence = { price: closePrice, shown: result.price }
  if (result.price !== closePrice) return fail(rule, 'quote_mismatch', evidence)
  if (!reveal) return pass(rule, { ...evidence, hit: 'not_revealed' })
  const { cmp, threshold } = reveal.message.plan as FortunePlan
  const hit = evaluateClaim(cmp, threshold, closePrice)
  const hitEvidence = { ...evidence, hit }
  return result.hit === hit ? pass(rule, hitEvidence) : fail(rule, 'result_mismatch', hitEvidence)
}

function swapMatchesPlan(
  swap: SwapObservation | null,
  race: boolean,
  reveal: ConsensusMessage<RevealMessage> | null,
): RuleResult {
  const rule = 'swap_matches_plan'
  if (!race) return pass(rule, {}, 'race_only')
  if (!reveal) return pass(rule, { checked: false }, 'not_revealed')
  const { plan, swapTx, swapError } = reveal.message as RaceRevealMessage
  if (swapTx === null) return pass(rule, { swapError }, 'swap_skipped')
  if (!swap) return fail(rule, 'swap_missing', { swapTx })
  if (swap.hash !== swapTx) return fail(rule, 'swap_hash_mismatch', { swapTx, observed: swap.hash })
  if (!swap.found) return fail(rule, 'swap_not_found', { swapTx })
  const dir = plan.dir === 'FLAT' ? null : plan.dir
  const evidence = { swapTx, dir, sizeUsd: plan.sizeUsd, maxSlipBps: plan.maxSlipBps, observed: swap }
  if (swap.direction !== dir) return fail(rule, 'swap_direction_mismatch', evidence)
  if (!(plan.sizeUsd > 0) || !Number.isFinite(plan.sizeUsd) || !Number.isFinite(plan.maxSlipBps))
    throw new Error('plan size or slippage cap is not a usable number')
  if (swap.sizeUsd === null || !Number.isFinite(swap.sizeUsd)) return fail(rule, 'swap_size_mismatch', evidence)
  // Rounded to 1e-6 bps so float error at an exact cap (4.975 of 5 at 50 bps) does not fail it.
  const slippageBps = Math.round((Math.abs(plan.sizeUsd - swap.sizeUsd) / plan.sizeUsd) * 1e10) / 1e6
  const sized = { ...evidence, slippageBps }
  if (slippageBps > plan.maxSlipBps) return fail(rule, 'swap_size_mismatch', sized)
  return pass(rule, sized)
}

export async function verifyRound(input: VerifyInput): Promise<VerifyReport> {
  const race = input.id.startsWith('r-')
  const commits = input.commits.filter((c) => c.message.id === input.id && c.message.ghost === input.ghost)
  const commit = commits[0]
  const { reveal } = input
  const single = await guard('single_commit', () => singleCommit(commits))
  const proven = await guard('commitment_matches', () => commitmentMatches(commit, reveal))
  // Rules 2, 4, 5 and 6 read times and plan fields only once the plan is proven against the commitment.
  const verified = proven.ok ? reveal : null
  const rules = [
    single,
    await guard('commit_before_open', () => commitBeforeOpen(input.id, race, commit, verified)),
    proven,
    await guard('reveal_after_close', () => revealAfterClose(input.id, race, commit, reveal, verified)),
    await guard('quotes_match_result', () => quotesMatchResult(input, race, verified)),
    await guard('swap_matches_plan', () => swapMatchesPlan(input.swap, race, verified)),
  ]
  return { id: input.id, ok: rules.every((r) => r.ok), rules }
}
