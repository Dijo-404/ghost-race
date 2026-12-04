import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import {
  getFortune,
  insertFortune,
  listDueFortunes,
  listFortunes,
  listRevealedFortuneOutcomes,
  PaymentReplayedError,
  updateFortune,
  type FortuneOutcomeUpdate,
  type NewFortune,
} from './fortunes.js'
import { migrate } from './migrate.js'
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
  await db.pool.query('truncate fortunes')
})

const fortune = (id: string, payment: string, deadline: string): NewFortune => ({
  id,
  buyer_account: '0.0.123456',
  payment_tx: payment,
  commit_seq: '5',
  commit_ts: '1764929100.000000000',
  deadline: new Date(deadline),
})

describe('insertFortune', () => {
  it('twice with one id returns the same row', async () => {
    const f = fortune('f-1', 'tx-1', '2026-12-05T09:00:00Z')
    const first = await insertFortune(db.pool, f)
    const second = await insertFortune(db.pool, f)
    expect(second).toEqual(first)
    expect(await listFortunes(db.pool)).toHaveLength(1)
  })

  it('throws PaymentReplayedError when payment_tx belongs to another id', async () => {
    await insertFortune(db.pool, fortune('f-1', 'tx-1', '2026-12-05T09:00:00Z'))
    await expect(insertFortune(db.pool, fortune('f-2', 'tx-1', '2026-12-05T09:00:00Z'))).rejects.toBeInstanceOf(PaymentReplayedError)
    expect(await getFortune(db.pool, 'f-2')).toBeNull()
  })
})

describe('listFortunes', () => {
  it('returns every row', async () => {
    await insertFortune(db.pool, fortune('f-1', 'tx-1', '2026-12-05T09:00:00Z'))
    await insertFortune(db.pool, fortune('f-2', 'tx-2', '2026-12-05T11:00:00Z'))
    expect((await listFortunes(db.pool)).map((f) => f.id).sort()).toEqual(['f-1', 'f-2'])
  })
})

describe('updateFortune', () => {
  it('ignores non-indexer keys and an empty patch changes nothing', async () => {
    await insertFortune(db.pool, fortune('f-1', 'tx-1', '2026-12-05T09:00:00Z'))
    const before = await getFortune(db.pool, 'f-1')
    await updateFortune(db.pool, 'f-1', { buyer_account: 'x' } as unknown as FortuneOutcomeUpdate)
    await updateFortune(db.pool, 'f-1', {})
    expect(await getFortune(db.pool, 'f-1')).toEqual(before)
  })

  it('sets only the given indexer columns', async () => {
    await insertFortune(db.pool, fortune('f-1', 'tx-1', '2026-12-05T09:00:00Z'))
    await updateFortune(db.pool, 'f-1', { status: 'revealed', result_seq: '77' })
    const after = await getFortune(db.pool, 'f-1')
    expect(after?.status).toBe('revealed')
    expect(after?.result_seq).toBe('77')
    expect(after?.buyer_account).toBe('0.0.123456')
    expect(after?.commit_seq).toBe('5')
  })

  it('throws for a missing id', async () => {
    await expect(updateFortune(db.pool, 'nope', { status: 'revealed' })).rejects.toThrow('fortune not found: nope')
  })
})

describe('listDueFortunes and listRevealedFortuneOutcomes', () => {
  it('return only matching rows', async () => {
    await insertFortune(db.pool, fortune('f-1', 'tx-1', '2026-12-05T09:00:00Z'))
    await insertFortune(db.pool, fortune('f-2', 'tx-2', '2026-12-05T11:00:00Z'))
    await insertFortune(db.pool, fortune('f-3', 'tx-3', '2026-12-05T08:00:00Z'))
    await updateFortune(db.pool, 'f-3', { outcome: 'win' })
    await updateFortune(db.pool, 'f-1', { status: 'revealed', outcome: 'win' })
    await insertFortune(db.pool, fortune('f-4', 'tx-4', '2026-12-05T08:30:00Z'))
    await updateFortune(db.pool, 'f-4', { status: 'revealed' })

    expect((await listDueFortunes(db.pool, new Date('2026-12-05T10:00:00Z'))).map((f) => f.id)).toEqual(['f-4'])
    expect(await listRevealedFortuneOutcomes(db.pool)).toEqual([
      { id: 'f-1', outcome: 'win' },
      { id: 'f-4', outcome: null },
    ])
  })
})
