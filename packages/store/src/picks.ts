import type { Pool } from 'pg'
import type { PicksRow } from './types.js'

export interface NewPick {
  round_id: string
  player_account: string
  choice: 'UP' | 'DOWN'
  payment_tx: string
  paid_at: string | null
}

export class PaymentReplayedError extends Error {
  constructor() {
    super('payment_tx already used')
    this.name = 'PaymentReplayedError'
  }
}

export function isUniqueViolation(err: unknown, constraint: string): boolean {
  const e = err as { code?: unknown; constraint?: unknown } | null
  return e?.code === '23505' && e.constraint === constraint
}

export async function insertPick(pool: Pool, pick: NewPick): Promise<PicksRow> {
  try {
    const { rows } = await pool.query<PicksRow>(
      'insert into picks (round_id, player_account, choice, payment_tx, paid_at) values ($1, $2, $3, $4, $5) returning *',
      [pick.round_id, pick.player_account, pick.choice, pick.payment_tx, pick.paid_at],
    )
    return rows[0] as PicksRow
  } catch (err) {
    if (isUniqueViolation(err, 'picks_payment_tx_key')) throw new PaymentReplayedError()
    throw err
  }
}

export async function listPicksForRound(pool: Pool, roundId: string): Promise<PicksRow[]> {
  const { rows } = await pool.query<PicksRow>('select * from picks where round_id = $1 order by id', [roundId])
  return rows
}

export async function listPendingPicks(pool: Pool): Promise<PicksRow[]> {
  const { rows } = await pool.query<PicksRow>('select * from picks where hcs_seq is null order by id')
  return rows
}

export async function setPickHcsSeq(
  pool: Pool,
  id: string,
  hcsSeq: string | null,
  ledgerSeq: string | null,
  hcsTs?: string | null,
): Promise<void> {
  await pool.query(
    'update picks set hcs_seq = coalesce($2, hcs_seq), ledger_seq = coalesce($3, ledger_seq), hcs_ts = coalesce($4, hcs_ts) where id = $1',
    [id, hcsSeq, ledgerSeq, hcsTs ?? null],
  )
}

export async function setPickOutcome(pool: Pool, id: string, outcome: string, refundTx: string | null): Promise<void> {
  await pool.query('update picks set outcome = $2, refund_tx = coalesce($3, refund_tx) where id = $1', [id, outcome, refundTx])
}

export interface PlayerPick {
  round_id: string
  choice: 'UP' | 'DOWN'
  outcome: string | null
  payment_tx: string
  paid_at: string | null
  refund_tx: string | null
  hcs_seq: string | null
  hcs_ts: string | null
  paid_tinybar: string | null
}

export interface PlayerTotals {
  picks: number
  wins: number
  losses: number
  refunds: number
  paid_tinybar: string
}

// The refund record is the kv key settlement writes when it refunds a late pick; the pick row may not hold it yet.
const PLAYER_JOINS = `
  from picks p
  left join kv k on k.key = 'pick-refund:' || p.id::text
  left join ledger l on l.tx = p.payment_tx and l.kind = 'revenue' and l.source = 'entry'`
const REFUND_TX = "coalesce(p.refund_tx, k.value #>> '{}')"

export async function listPlayerPicks(pool: Pool, account: string, limit: number): Promise<PlayerPick[]> {
  const { rows } = await pool.query<PlayerPick>(
    `select p.round_id, p.choice, p.outcome, p.payment_tx, p.paid_at, ${REFUND_TX} as refund_tx,
            p.hcs_seq::text as hcs_seq, p.hcs_ts, l.amount_tinybar::text as paid_tinybar
     ${PLAYER_JOINS}
     where p.player_account = $1
     order by p.id desc
     limit $2`,
    [account, limit],
  )
  return rows
}

export async function playerPickTotals(pool: Pool, account: string): Promise<PlayerTotals> {
  const { rows } = await pool.query<PlayerTotals>(
    `select count(p.id)::int as picks,
            count(p.id) filter (where p.outcome = 'player_beats_ghost')::int as wins,
            count(p.id) filter (where p.outcome = 'ghost_wins')::int as losses,
            count(p.id) filter (where ${REFUND_TX} is not null)::int as refunds,
            coalesce(sum(l.amount_tinybar), 0)::text as paid_tinybar
     ${PLAYER_JOINS}
     where p.player_account = $1`,
    [account],
  )
  return rows[0] as PlayerTotals
}
