import { readFile } from 'node:fs/promises'
import type { Pool } from 'pg'

const schemaUrl = new URL('../schema.sql', import.meta.url)

export async function migrate(pool: Pool): Promise<void> {
  const sql = await readFile(schemaUrl, 'utf8')
  const client = await pool.connect()
  try {
    await client.query('begin')
    await client.query("select pg_advisory_xact_lock(hashtext('ghost-race-schema'))")
    await client.query(sql)
    await client.query('commit')
  } catch (err) {
    await client.query('rollback').catch(() => {})
    client.release(true)
    throw err
  }
  client.release()
}
