import { REVEAL_GRACE_SECONDS, ROUND_SECONDS } from '@ghost/protocol/constants'
import type { FortunePlan, RaceRevealMessage } from '@ghost/protocol/types'
import type { RuleName, RuleResult, SwapObservation, VerifyInput } from '@ghost/protocol/verify'
import { sepoliaTx } from '../../lib/links'
import type { Check, SwapNote } from './check'

export type RowState = 'pending' | 'ok' | 'fail' | 'waiting' | 'unchecked'

export type Row = {
  rule: RuleName
  title: string
  state: RowState
  reason: string
  evidence: Record<string, unknown>
  link: string | null
}

const TITLES: Record<RuleName, string> = {
  single_commit: 'One commit for this ghost and round',
  commit_before_open: 'Commit sealed before the round opened',
  commitment_matches: 'Commitment matches the reveal',
  reveal_after_close: 'Reveal landed after the round closed',
  quotes_match_result: 'Quotes reproduce the result',
  swap_matches_plan: 'Swap matches the plan',
}

const REASONS: Record<string, string> = {
  no_commit: 'No commit for this ghost and round.',
  duplicate_commit: 'More than one commit for this round. The round is void.',
  commit_after_open: 'The commit landed after the round opened.',
  commit_after_close: 'The commit landed after the fortune closed.',
  times_mismatch: 'The commit declares different round times.',
  commitment_mismatch: 'Commitment does not match the revealed plan and salt.',
  salt_format: 'The revealed salt is not 32 bytes of hex.',
  reveal_missing: 'No reveal within the grace period.',
  reveal_before_close: 'The reveal landed before the round closed.',
  quote_missing: 'A quote for this round is missing.',
  quote_mismatch: 'The quotes do not reproduce the move shown.',
  result_mismatch: "The result shown does not match the ghost's plan.",
  no_result: 'No result is posted for this round.',
  swap_missing: 'The swap transaction could not be read.',
  swap_hash_mismatch: 'The observed swap is a different transaction.',
  swap_not_found: 'The swap transaction is not found on Sepolia.',
  swap_direction_mismatch: 'The swap went the other way from the plan.',
  swap_size_mismatch: 'The swap size differs from the plan.',
  invalid_input: 'The round data could not be parsed.',
}

const UNCHECKED_TEXT = 'Not checked: no proven reveal.'

const WAITING_REASONS: Record<string, string> = {
  reveal_missing: 'No reveal yet.',
  swap_missing: 'Sepolia RPC not set.',
}

const UNCHECKED = new Set(['not_revealed', 'race_only'])

export function plainReason(r: RuleResult): string {
  if (r.ok) return r.reason === 'swap_skipped' ? 'Swap skipped.' : UNCHECKED.has(r.reason) ? UNCHECKED_TEXT : 'Passed.'
  return REASONS[r.reason] ?? r.reason
}

// Race rounds close five minutes after their ID time; fortunes close at the plan's deadline.
export function closesAtMs(input: VerifyInput): number | null {
  if (input.id.startsWith('r-')) {
    const m = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/.exec(input.id)
    return m ? Date.parse(`${m[1]}:00Z`) + ROUND_SECONDS * 1000 : null
  }
  const plan = input.reveal?.message.plan as FortunePlan | undefined
  const deadline = plan?.deadline ?? input.commits[0]?.message.closesAt
  return deadline ? Date.parse(deadline) : null
}

function stateOf(r: RuleResult, now: number, closesMs: number | null, note: SwapNote): RowState {
  if (r.ok && UNCHECKED.has(r.reason)) return 'unchecked'
  if (r.ok) return 'ok'
  if (r.rule === 'reveal_after_close' && r.reason === 'reveal_missing' && closesMs !== null)
    return now < closesMs + REVEAL_GRACE_SECONDS * 1000 ? 'waiting' : 'fail'
  if (r.rule === 'swap_matches_plan' && r.reason === 'swap_missing' && note) return 'waiting'
  return 'fail'
}

const SWAP_NOTES: Record<Exclude<SwapNote, null>, string> = {
  rpc_missing: 'Sepolia RPC not set.',
  rpc_error: 'Could not reach the Sepolia RPC.',
  address_missing: 'The ghost name has no address on ENS.',
}

function reasonOf(r: RuleResult, state: RowState, check: Check): string {
  if (state === 'waiting' && r.rule === 'swap_matches_plan') return SWAP_NOTES[check.swapNote ?? 'rpc_error']
  if (state === 'waiting') return WAITING_REASONS[r.reason] ?? plainReason(r)
  if (r.rule === 'swap_matches_plan' && typeof r.evidence.slippageBps === 'number') {
    const observed = (r.evidence.observed as SwapObservation).sizeUsd
    return `Swap received ${observed} USDC for a planned ${r.evidence.sizeUsd} USDC: ${r.evidence.slippageBps} bps off, cap ${r.evidence.maxSlipBps} bps.`
  }
  if (r.rule === 'swap_matches_plan' && r.reason === 'swap_not_found' && check.swapMined) return 'The swap was mined and reverted on Sepolia.'
  if (r.ok && r.rule === 'swap_matches_plan' && r.reason === 'swap_skipped') {
    const error = r.evidence.swapError
    return typeof error === 'string' ? `Swap skipped: ${error}` : 'Swap skipped.'
  }
  return plainReason(r)
}

function linkOf(r: RuleResult, input: VerifyInput): string | null {
  switch (r.rule) {
    case 'single_commit':
    case 'commit_before_open':
      return input.commits[0]?.ref.url ?? null
    case 'commitment_matches':
    case 'reveal_after_close':
      return input.reveal?.ref.url ?? null
    case 'quotes_match_result': {
      const quote = input.quotes.find((q) => q.message.phase === 'close') ?? input.quotes[0]
      return quote?.ref.url ?? null
    }
    case 'swap_matches_plan': {
      const tx = input.reveal ? (input.reveal.message as RaceRevealMessage).swapTx : null
      return tx ? sepoliaTx(tx) : null
    }
  }
}

// Fortunes have five rows: rule 6 is a race-only evidence check.
export function buildRows(input: VerifyInput, check: Check, now: number): Row[] {
  const closesMs = closesAtMs(input)
  const race = input.id.startsWith('r-')
  return check.report.rules
    .filter((r) => race || r.rule !== 'swap_matches_plan')
    .map((r) => {
      const state = stateOf(r, now, closesMs, check.swapNote)
      return {
        rule: r.rule,
        title: TITLES[r.rule],
        state,
        reason: reasonOf(r, state, check),
        evidence: r.evidence,
        link: linkOf(r, input),
      }
    })
}

export type Header = { tone: 'neutral' | 'ok' | 'fail'; text: string }

export function headerOf(rows: Row[]): Header {
  const failed = rows.find((r) => r.state === 'fail')
  if (failed) return { tone: 'fail', text: `Verify failed: ${failed.reason}` }
  const waiting = rows.find((r) => r.state === 'waiting')
  if (waiting) return { tone: 'neutral', text: `Waiting: ${waiting.reason}` }
  if (rows.some((r) => r.state === 'unchecked')) return { tone: 'neutral', text: 'Not fully checked: no proven reveal.' }
  return { tone: 'ok', text: 'Verified: all checks pass' }
}
