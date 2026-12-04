import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { migrate } from './migrate.js'
import { getKv, setKv } from './kv.js'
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
  await db.pool.query('truncate kv')
})

describe('kv', () => {
  it('round-trips an object and overwrites on set', async () => {
    await setKv(db.pool, 'guardrail:daily', { day: '2026-12-05', spent: 3 })
    await setKv(db.pool, 'guardrail:daily', { day: '2026-12-05', spent: 4 })
    expect(await getKv(db.pool, 'guardrail:daily')).toEqual({ day: '2026-12-05', spent: 4 })
  })

  it('returns null for a missing key', async () => {
    expect(await getKv(db.pool, 'missing')).toBeNull()
  })
})
