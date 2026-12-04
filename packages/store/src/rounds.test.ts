import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from './migrate.js'
import { getRound, listRounds, upsertRound, type RoundUpsert } from './rounds.js'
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
  await db.pool.query('truncate rounds')
})

const base = {
  id: 'r-1',
  opens_at: new Date('2026-12-05T10:05:00Z'),
  closes_at: new Date('2026-12-05T10:10:00Z'),
}

describe('upsertRound', () => {
  it('twice with the same input leaves one row equal to the first result', async () => {
    await upsertRound(db.pool, base)
    const first = await getRound(db.pool, 'r-1')
    await upsertRound(db.pool, base)
    expect(await listRounds(db.pool)).toEqual([first])
  })

  it('null clears only that column and omitted keys stay unchanged', async () => {
    await upsertRound(db.pool, { ...base, move_bps: 12, ghost_dir: 'UP', plan: { dir: 'UP', pUp: 0.6 } })
    await upsertRound(db.pool, { id: 'r-1', opens_at: base.opens_at, closes_at: base.closes_at, move_bps: null })
    const row = await getRound(db.pool, 'r-1')
    expect(row?.move_bps).toBeNull()
    expect(row?.ghost_dir).toBe('UP')
    expect(row?.plan).toEqual({ dir: 'UP', pUp: 0.6 })
  })

  it('ignores an unknown key', async () => {
    await expect(upsertRound(db.pool, { ...base, bogus: 1 } as unknown as RoundUpsert)).resolves.toBeUndefined()
    expect(await getRound(db.pool, 'r-1')).not.toHaveProperty('bogus')
  })
})

describe('getRound', () => {
  it('returns null for a missing id', async () => {
    expect(await getRound(db.pool, 'nope')).toBeNull()
  })
})

describe('listRounds', () => {
  it('returns the newest rounds first and respects limit', async () => {
    await upsertRound(db.pool, { ...base, id: 'old', opens_at: new Date('2026-12-05T09:00:00Z'), closes_at: new Date('2026-12-05T09:05:00Z') })
    await upsertRound(db.pool, { ...base, id: 'mid', opens_at: new Date('2026-12-05T10:00:00Z'), closes_at: new Date('2026-12-05T10:05:00Z') })
    await upsertRound(db.pool, { ...base, id: 'new', opens_at: new Date('2026-12-05T11:00:00Z'), closes_at: new Date('2026-12-05T11:05:00Z') })
    expect((await listRounds(db.pool, { limit: 2 })).map((r) => r.id)).toEqual(['new', 'mid'])
    expect((await listRounds(db.pool)).map((r) => r.id)).toEqual(['new', 'mid', 'old'])
  })
})
