import { describe, expect, it } from 'vitest'
import { startTestDb } from './testing.js'

describe('startTestDb', () => {
  it('returns a working pool and closes twice without throwing', async () => {
    const db = await startTestDb()
    const { rows } = await db.pool.query<{ n: number }>('select 1 as n')
    expect(rows[0]?.n).toBe(1)
    await expect(db.close()).resolves.toBeUndefined()
    await expect(db.close()).resolves.toBeUndefined()
  })
})
