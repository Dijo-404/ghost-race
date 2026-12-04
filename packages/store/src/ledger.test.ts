import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { listLedger, upsertLedgerEntry } from './ledger.js'
import { migrate } from './migrate.js'
import { startTestDb, type TestDb } from './testing.js'
import type { LedgerRow } from './types.js'

let db: TestDb

beforeAll(async () => {
  db = await startTestDb()
  await migrate(db.pool)
})

afterAll(async () => {
  await db.close()
})

beforeEach(async () => {
  await db.pool.query('truncate ledger')
})

const entry = (seq: string, extra: Partial<LedgerRow> = {}): LedgerRow => ({
  seq,
  consensus_ts: `1764929${seq.padStart(3, '0')}.000000000`,
  kind: 'revenue',
  source: 'settlement',
  amount_tinybar: '50000000',
  unit: 'tinybar',
  counterparty: null,
  payee: null,
  tx: null,
  ref: null,
  is_team: false,
  ...extra,
})

describe('upsertLedgerEntry', () => {
  it('round-trips unit and payee', async () => {
    await upsertLedgerEntry(db.pool, entry('1', { unit: 'wei', payee: '0.0.G' }))
    const [row] = await listLedger(db.pool)
    expect(row).toMatchObject({ seq: '1', unit: 'wei', payee: '0.0.G' })
  })

  it('a replay of the same seq leaves one row', async () => {
    await upsertLedgerEntry(db.pool, entry('1'))
    await upsertLedgerEntry(db.pool, entry('1'))
    expect(await listLedger(db.pool)).toHaveLength(1)
  })
})

describe('listLedger', () => {
  it('returns the two highest seq, newest first, with limit 2', async () => {
    await upsertLedgerEntry(db.pool, entry('9'))
    await upsertLedgerEntry(db.pool, entry('10'))
    await upsertLedgerEntry(db.pool, entry('2'))
    expect((await listLedger(db.pool, { limit: 2 })).map((r) => r.seq)).toEqual(['10', '9'])
    expect((await listLedger(db.pool)).map((r) => r.seq)).toEqual(['10', '9', '2'])
  })
})
