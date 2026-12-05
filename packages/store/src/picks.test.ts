import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from './migrate.js'
import {
  insertPick,
  listPendingPicks,
  listPicksForRound,
  listPlayerPicks,
  PaymentReplayedError,
  playerPickTotals,
  setPickHcsSeq,
  setPickOutcome,
  type NewPick,
} from './picks.js'
import { startTestDb, type TestDb } from './testing.js'

let db: TestDb

beforeAll(async () => {
  db = await startTestDb()
  await migrate(db.pool)
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.pool.query('truncate picks')
})

const pick: NewPick = {
  round_id: 'r-1',
  player_account: '0.0.123456',
  choice: 'UP',
  payment_tx: '0.0.123456@1764929110.000000000',
  paid_at: null,
}

describe('insertPick', () => {
  it('throws PaymentReplayedError for a used payment_tx and keeps one row', async () => {
    await insertPick(db.pool, pick)
    await expect(insertPick(db.pool, { ...pick, player_account: '0.0.999' })).rejects.toBeInstanceOf(PaymentReplayedError)
    expect(await listPicksForRound(db.pool, 'r-1')).toHaveLength(1)
  })

  it('saves the pick as pending', async () => {
    const row = await insertPick(db.pool, pick)
    expect(row.hcs_seq).toBeNull()
    expect((await listPendingPicks(db.pool)).map((p) => p.id)).toEqual([row.id])
  })
})

describe('setPickHcsSeq', () => {
  it('removes the pick from pending and sets hcs_ts; repeating does not throw', async () => {
    const row = await insertPick(db.pool, pick)
    await setPickHcsSeq(db.pool, row.id, '55', '9', '1764929110.000000000')
    expect(await listPendingPicks(db.pool)).toEqual([])
    const [after] = await listPicksForRound(db.pool, 'r-1')
    expect(after?.hcs_ts).toBe('1764929110.000000000')
    await expect(setPickHcsSeq(db.pool, row.id, '55', '9', '1764929110.000000000')).resolves.toBeUndefined()
  })

  it('a null argument leaves its column unchanged', async () => {
    const row = await insertPick(db.pool, pick)
    await setPickHcsSeq(db.pool, row.id, '55', '9', '1764929110.000000000')
    await setPickHcsSeq(db.pool, row.id, '55', null, null)
    const [after] = await listPicksForRound(db.pool, 'r-1')
    expect(after?.ledger_seq).toBe('9')
    expect(after?.hcs_ts).toBe('1764929110.000000000')
  })
})

describe('setPickOutcome', () => {
  it('sets outcome and keeps refund_tx when null is passed', async () => {
    const row = await insertPick(db.pool, pick)
    await setPickOutcome(db.pool, row.id, 'player_beats_ghost', '0.0.G@1')
    await setPickOutcome(db.pool, row.id, 'late', null)
    const [after] = await listPicksForRound(db.pool, 'r-1')
    expect(after?.outcome).toBe('late')
    expect(after?.refund_tx).toBe('0.0.G@1')
  })
})

describe('player picks', () => {
  beforeEach(async () => {
    await db.pool.query('truncate picks, kv, ledger')
  })

  const addPick = (round: string, account: string, payment: string, paidAt: string | null = null) =>
    insertPick(db.pool, { round_id: round, player_account: account, choice: 'UP', payment_tx: payment, paid_at: paidAt })

  it('lists only the account, newest first, with its refund record and paid amount', async () => {
    const first = await addPick('r-1', '0.0.5', '0.0.5@1.000000001', '2026-12-05T10:05:12Z')
    const second = await addPick('r-2', '0.0.5', '0.0.5@2.000000001')
    await addPick('r-3', '0.0.9', '0.0.9@3.000000001')
    await setPickOutcome(db.pool, first.id, 'player_beats_ghost', '0.0.G@10')
    await db.pool.query(
      "insert into kv (key, value) values ($1, '\"0.0.G@20\"')",
      [`pick-refund:${second.id}`],
    )
    await db.pool.query(
      "insert into ledger (seq, consensus_ts, kind, source, amount_tinybar, tx) values (1, '1.0', 'revenue', 'entry', 50000000, '0.0.5@1.000000001')",
    )

    const rows = await listPlayerPicks(db.pool, '0.0.5', 100)
    expect(rows.map((r) => r.round_id)).toEqual(['r-2', 'r-1'])
    expect(rows[0]).toMatchObject({ refund_tx: '0.0.G@20', paid_tinybar: null, outcome: null })
    expect(rows[1]).toMatchObject({ refund_tx: '0.0.G@10', outcome: 'player_beats_ghost', paid_tinybar: '50000000', paid_at: '2026-12-05T10:05:12Z' })
  })

  it('honours the limit', async () => {
    await addPick('r-1', '0.0.5', '0.0.5@1.000000001')
    await addPick('r-2', '0.0.5', '0.0.5@2.000000001')
    expect(await listPlayerPicks(db.pool, '0.0.5', 1)).toHaveLength(1)
  })

  it('totals count every pick of the account, not just the listed ones', async () => {
    const won = await addPick('r-1', '0.0.5', '0.0.5@1.000000001')
    const lost = await addPick('r-2', '0.0.5', '0.0.5@2.000000001')
    await addPick('r-3', '0.0.5', '0.0.5@3.000000001')
    await addPick('r-4', '0.0.9', '0.0.9@4.000000001')
    await setPickOutcome(db.pool, won.id, 'player_beats_ghost', '0.0.G@10')
    await setPickOutcome(db.pool, lost.id, 'ghost_wins', null)
    await db.pool.query(
      "insert into ledger (seq, consensus_ts, kind, source, amount_tinybar, tx) values (1, '1.0', 'revenue', 'entry', 50000000, '0.0.5@1.000000001'), (2, '2.0', 'revenue', 'entry', 50000000, '0.0.5@2.000000001')",
    )
    expect(await playerPickTotals(db.pool, '0.0.5')).toEqual({ picks: 3, wins: 1, losses: 1, refunds: 1, paid_tinybar: '100000000' })
  })

  it('an unknown account has zero totals and no rows', async () => {
    expect(await listPlayerPicks(db.pool, '0.0.404', 100)).toEqual([])
    expect(await playerPickTotals(db.pool, '0.0.404')).toEqual({ picks: 0, wins: 0, losses: 0, refunds: 0, paid_tinybar: '0' })
  })
})
