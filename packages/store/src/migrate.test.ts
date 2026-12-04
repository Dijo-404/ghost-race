import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createPool } from './index.js'
import { migrate } from './migrate.js'
import { startTestDb, type TestDb } from './testing.js'

const tables = 'cursor, fortunes, kv, ledger, pending_refunds, picks, rounds'

describe('migrate', () => {
  let db: TestDb

  beforeEach(async () => {
    db = await startTestDb()
  })

  afterEach(async () => {
    await db.close()
  })

  it('runs twice without error and creates exactly the seven tables', async () => {
    await migrate(db.pool)
    await migrate(db.pool)
    const { rows } = await db.pool.query<{ table_name: string }>(
      "select table_name from information_schema.tables where table_schema='public' order by 1",
    )
    expect(rows.map((r) => r.table_name).join(', ')).toBe(tables)
  })

  it('gives picks a unique constraint on payment_tx', async () => {
    const { rows } = await db.pool.query(
      "select 1 from information_schema.table_constraints where table_name='picks' and constraint_type='UNIQUE'",
    )
    expect(rows).toHaveLength(1)
    await db.pool.query(
      "insert into picks (round_id, player_account, choice, payment_tx) values ('r1', 'a', 'UP', 'tx1')",
    )
    await expect(
      db.pool.query("insert into picks (round_id, player_account, choice, payment_tx) values ('r1', 'b', 'UP', 'tx1')"),
    ).rejects.toThrow(/duplicate key|unique/)
  })

  it('resolves two concurrent migrations on two pools to the same database', async () => {
    const url = db.pool.options.connectionString as string
    const pools = [createPool(url), createPool(url)]
    try {
      await expect(Promise.all(pools.map((p) => migrate(p)))).resolves.toEqual([undefined, undefined])
    } finally {
      await Promise.all(pools.map((p) => p.end()))
    }
  })
})
