import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from './migrate.js'
import {
  insertPick,
  listPendingPicks,
  listPicksForRound,
  PaymentReplayedError,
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
