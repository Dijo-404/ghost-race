import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import type { Round, RoundPick, SettleOutcome, VoidReason } from '../../lib/api.types'

const VERDICT: Record<SettleOutcome, string> = {
  player_beats_ghost: 'You beat the ghost!',
  tie: 'Tie.',
  ghost_wins: 'The ghost wins.',
  both_lose: 'Both lose.',
}

const VOID_WORDS: Record<VoidReason, string> = {
  quote_unavailable: 'the price quote was unavailable',
  duplicate_commit: 'the ghost sealed more than one plan',
  ghost_paused: 'the ghost was paused',
  missing_reveal: 'the ghost did not reveal in time',
}

export type RefundView = { state: 'none' } | { state: 'settling' } | { state: 'refunded'; tx: string }

function isVerdict(outcome: RoundPick['outcome']): outcome is SettleOutcome {
  return outcome !== null && Object.hasOwn(VERDICT, outcome)
}

export function voidText(reason: VoidReason): string {
  return `Round void: ${VOID_WORDS[reason]}.`
}

export function myPick(round: Round, account: string | null): RoundPick | null {
  if (!account) return null
  return round.picks.find((p) => p.player === account) ?? null
}

export function headline(round: Round, pick: RoundPick | null): string | null {
  const result = round.result
  if (!result) return null
  if (result.status === 'void') return voidText(result.reason)
  if (!pick) return `Ghost: ${result.ghostDir}. You did not play this round.`
  const verdict = isVerdict(pick.outcome) ? ` ${VERDICT[pick.outcome]}` : ''
  return `Ghost: ${result.ghostDir}. You: ${pick.choice}.${verdict}`
}

// Shared image has no viewer, so it cannot name the player's pick.
export function ogText(round: Round): string {
  const result = round.result
  if (!result) return waitingText(round, null)
  if (result.status === 'void') return voidText(result.reason)
  return `Ghost: ${result.ghostDir}. ${result.ghostCorrect ? 'The ghost called it.' : 'The ghost missed.'}`
}

export function waitingText(round: Round, nowMs: number | null): string {
  if (round.reveal) return 'Scoring the round.'
  const overdueAt = Date.parse(round.closesAt) + REVEAL_GRACE_SECONDS * 1000
  if (nowMs !== null && nowMs >= overdueAt) return 'Ghost reveal is overdue.'
  return 'Ghost reveal pending.'
}

export function refundView(round: Round, pick: RoundPick | null): RefundView {
  if (!pick) return { state: 'none' }
  const applies = pick.outcome === 'player_beats_ghost' || round.result?.status === 'void'
  if (!applies) return { state: 'none' }
  return pick.refundTx ? { state: 'refunded', tx: pick.refundTx } : { state: 'settling' }
}

export function needsPoll(round: Round, account: string | null): boolean {
  const pick = myPick(round, account)
  return round.result === null || (pick !== null && pick.outcome === null) || refundView(round, pick).state === 'settling'
}
