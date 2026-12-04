export type Game = 'race' | 'fortune'
export type RaceId = `r-${string}`
export type FortuneId = `f-${string}`
export type GameId = RaceId | FortuneId

export type Dir = 'UP' | 'DOWN' | 'FLAT'
export type Choice = 'UP' | 'DOWN'
export type Outcome = 'player_beats_ghost' | 'tie' | 'ghost_wins' | 'both_lose' | 'void'
export type VoidReason = 'quote_unavailable' | 'duplicate_commit' | 'ghost_paused' | 'missing_reveal'
export type LedgerKind = 'revenue' | 'cost' | 'veto'
export type LedgerSource = 'entry' | 'fortune' | 'refund' | 'hcs' | 'gas' | 'input' | 'guardrail'

export interface HcsRef {
  topicId: string
  sequence: number
  consensusTimestamp: string
  url: string
}

export interface RacePlan {
  dir: Dir
  pUp: number
  sizeUsd: number
  maxSlipBps: number
}

export interface FortunePlan {
  asset: string
  cmp: 'lt' | 'gt'
  threshold: string
  deadline: string
  text: string
}

export type Plan = RacePlan | FortunePlan

export interface RaceCommitMessage {
  v: 1
  type: 'commit'
  game: 'race'
  id: RaceId
  ghost: string
  commitment: string
  opensAt: string
  closesAt: string
}

export interface FortuneCommitMessage {
  v: 1
  type: 'commit'
  game: 'fortune'
  id: FortuneId
  ghost: string
  commitment: string
  opensAt: string
  closesAt: string
}

export type CommitMessage = RaceCommitMessage | FortuneCommitMessage

export interface RaceRevealMessage {
  v: 1
  type: 'reveal'
  game?: 'race'
  id: RaceId
  plan: RacePlan
  salt: string
  swapTx: string | null
  swapError: string | null
}

export interface FortuneRevealMessage {
  v: 1
  type: 'reveal'
  game: 'fortune'
  id: FortuneId
  plan: FortunePlan
  salt: string
}

export type RevealMessage = RaceRevealMessage | FortuneRevealMessage

interface QuoteFields {
  v: 1
  type: 'quote'
  chainId: number
  tokenIn: string
  tokenOut: string
  amountIn: string
  amountOut: string
  quoteId: string
  requestedAt: string
}

export interface RaceQuoteMessage extends QuoteFields {
  id: RaceId
  phase: 'open' | 'close'
}

export interface FortuneQuoteMessage extends QuoteFields {
  id: FortuneId
  phase: 'close'
}

export type QuoteMessage = RaceQuoteMessage | FortuneQuoteMessage

export interface PickMessage {
  v: 1
  type: 'pick'
  id: RaceId
  player: string
  choice: Choice
  paymentTx: string
}

export interface RaceResultMessage {
  v: 1
  type: 'result'
  id: RaceId
  status: 'ok'
  moveBps: number
  flat: boolean
  ghostDir: Dir
  ghostCorrect: boolean
  brier: number
}

export interface FortuneResultMessage {
  v: 1
  type: 'result'
  id: FortuneId
  status: 'ok'
  hit: boolean
  price: string
}

export interface VoidResultMessage {
  v: 1
  type: 'result'
  id: GameId
  status: 'void'
  reason: VoidReason
}

export type ResultMessage = RaceResultMessage | FortuneResultMessage | VoidResultMessage

export interface SettleMessage {
  v: 1
  type: 'settle'
  id: RaceId
  player: string
  outcome: Outcome
  refundTx: string | null
}

export interface LedgerMessage {
  v: 1
  type: 'ledger'
  kind: LedgerKind
  source: LedgerSource
  amount: string
  unit: 'tinybar' | 'wei'
  payer?: string
  payee?: string
  tx?: string
  ref?: string
}

export type Message =
  | CommitMessage
  | RevealMessage
  | QuoteMessage
  | PickMessage
  | ResultMessage
  | SettleMessage
  | LedgerMessage
