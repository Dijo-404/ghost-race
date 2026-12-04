import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { getCursor, setCursor } from './cursor.js'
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
  await db.pool.query('truncate cursor')
})

describe('cursor', () => {
  it('never moves backwards', async () => {
    await setCursor(db.pool, '0.0.B', '10')
    await setCursor(db.pool, '0.0.B', '7')
    expect(await getCursor(db.pool, '0.0.B')).toBe('10')
  })

  it('returns 0 for an unknown topic', async () => {
    expect(await getCursor(db.pool, '0.0.unknown')).toBe('0')
  })
})
