import type {
  CommitMessage,
  Dir,
  GameId,
  HcsRef,
  QuoteMessage,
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
  slippageBps: number | null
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

export function verifyRound(input: VerifyInput): Promise<VerifyReport> {
  throw new Error('not implemented')
}
