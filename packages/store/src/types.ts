export interface RoundsRow {
  id: string
  opens_at: Date
  closes_at: Date
  status: string
  commit_seq: string | null
  commit_ts: string | null
  open_quote: unknown
  close_quote: unknown
  move_bps: number | null
  ghost_dir: string | null
  ghost_pup: string | null
  brier: string | null
  result: string | null
  void_reason: string | null
  reveal_seq: string | null
  result_seq: string | null
  result_ts: string | null
  plan: unknown
  swap_tx: string | null
  swap_error: string | null
}

export interface PicksRow {
  id: string
  round_id: string
  player_account: string
  choice: 'UP' | 'DOWN'
  payment_tx: string
  paid_at: string | null
  hcs_ts: string | null
  created_at: Date
  hcs_seq: string | null
  outcome: string | null
  refund_tx: string | null
  ledger_seq: string | null
}

export interface FortunesRow {
  id: string
  buyer_account: string | null
  payment_tx: string | null
  created_at: Date
  commit_seq: string | null
  commit_ts: string | null
  deadline: Date | null
  status: string
  claim_json: unknown
  reveal_seq: string | null
  result_seq: string | null
  close_quote: unknown
  outcome: string | null
}

export interface LedgerRow {
  seq: string
  consensus_ts: string
  kind: string
  source: string
  unit: string
  amount_tinybar: string
  counterparty: string | null
  payee: string | null
  tx: string | null
  ref: string | null
  is_team: boolean
}

export interface CursorRow {
  topic_id: string
  last_seq: string
}

export interface KvRow {
  key: string
  value: unknown
  updated_at: Date
}

export interface PendingRefundsRow {
  id: string
  payment_tx: string
  payer: string | null
  amount_tinybar: string
  ref: string
  reason: 'fortune_seal_failed'
  status: 'pending' | 'done'
  attempts: number
  last_error: string | null
  next_attempt_at: Date
  created_at: Date
  done_at: Date | null
}
