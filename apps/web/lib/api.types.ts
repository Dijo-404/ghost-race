// Shapes from docs/contracts/api.md and docs/contracts/protocol.md.

export type HcsRef = {
  topicId: string
  sequence: number
  consensusTimestamp: string
  url: string
}

export type Choice = 'UP' | 'DOWN'
export type Direction = 'UP' | 'DOWN' | 'FLAT'

export type RacePlan = {
  dir: Direction
  pUp: number
  sizeUsd: number
  maxSlipBps: number
}

export type FortunePlan = {
  asset: string
  cmp: 'lt' | 'gt'
  threshold: string
  deadline: string
  text: string
}

export type Quote = {
  price: string
  quoteId: string
  ref: HcsRef
}

export type RoundState = 'sealed' | 'entry' | 'racing' | 'closed' | 'revealed' | 'void'

export type SettleOutcome = 'player_beats_ghost' | 'tie' | 'ghost_wins' | 'both_lose'

export type VoidReason = 'quote_unavailable' | 'duplicate_commit' | 'ghost_paused' | 'missing_reveal'

export type CurrentRound = {
  id: string
  state: RoundState
  opensAt: string
  entryClosesAt: string
  closesAt: string
  entryFeeTinybar: string
  commit: HcsRef | null
  openQuote: Quote | null
  serverTime: string
}

export type RoundPick = {
  player: string
  choice: Choice
  paymentTx: string
  ref: HcsRef | null
  outcome: SettleOutcome | 'late' | 'void' | null
  refundTx: string | null
}

export type RoundResult =
  | {
      status: 'ok'
      moveBps: number
      flat: boolean
      ghostDir: Direction
      ghostCorrect: boolean
      brier: number
      ref: HcsRef
    }
  | {
      status: 'void'
      reason: VoidReason
      ref: HcsRef
    }

export type Round = {
  id: string
  state: RoundState
  opensAt: string
  closesAt: string
  commit: HcsRef | null
  openQuote: Quote | null
  closeQuote: Quote | null
  picks: RoundPick[]
  reveal: { plan: RacePlan; salt: string; ref: HcsRef } | null
  result: RoundResult | null
  swap: { tx: string | null; error: string | null } | null
}

export type PickRequest = {
  choice: Choice
  player: string
}

export type PickResponse = {
  pick: {
    id: string
    player: string
    choice: Choice
    paymentTx: string
  }
}

export type FortuneRequest = {
  buyer?: string
  horizon?: 'speed'
}

export type FortuneCreated = {
  id: string
  commit: HcsRef
  deadline: string
  feeTinybar: string
}

export type FortuneState = 'sealed' | 'revealed' | 'void'

export type Fortune = {
  id: string
  state: FortuneState
  deadline: string
  commit: HcsRef
  reveal: { plan: FortunePlan; salt: string; ref: HcsRef } | null
  outcome: { hit: boolean; price: string; closeQuote: Quote; ref: HcsRef } | null
}

export type GhostStats = {
  name: string
  ghostAccount: string
  topics: { commits: string; rounds: string; ledger: string }
  record: {
    w: number
    l: number
    t: number
    n: number
    brier: number | null
    fortuneHit: string
    updated: string | null
  }
  calibration: { bin: string; n: number; upRate: number | null }[]
  fortune: { hit: number; n: number }
}

export type LedgerEntry = {
  sequence: number
  consensusTimestamp: string
  kind: 'revenue' | 'cost' | 'veto'
  source: 'entry' | 'fortune' | 'refund' | 'hcs' | 'gas' | 'input' | 'guardrail'
  amountTinybar: string
  unit: 'tinybar' | 'wei'
  payee?: string | null
  counterparty: string
  tx: string
  ref: string
  isTeam: boolean
  url: string
}

export type Ledger = {
  entries: LedgerEntry[]
  totals: {
    revenueTinybar: string
    costTinybar: string
    netTinybar: string
    gasCostWei: string
    distinctOutsidePayers: number
  }
  teamAccounts: string[]
}

export type Health = {
  ok: boolean
  version: string
  db: boolean
  mirror: boolean
}

export type ErrorCode =
  | 'ENTRY_CLOSED'
  | 'ROUND_NOT_FOUND'
  | 'FORTUNE_NOT_FOUND'
  | 'INVALID_CHOICE'
  | 'INVALID_PLAYER'
  | 'ALREADY_PICKED'
  | 'PICK_IN_PROGRESS'
  | 'INVALID_HORIZON'
  | 'PAYMENT_REPLAYED'
  | 'PAYMENT_NOT_SETTLED'
  | 'GHOST_PAUSED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'NOT_FOUND'
  | 'INTERNAL'

export type ApiErrorBody = {
  error: {
    code: ErrorCode
    message: string
    hint: string
  }
}

export type Prices = {
  pair: string
  samples: { ts: string; price: string }[]
}
