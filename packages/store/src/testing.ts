import { createServer, type AddressInfo } from 'node:net'
import type { Pool } from 'pg'
import { createPool } from './index.js'
import { migrate } from './migrate.js'

export interface TestDb {
  pool: Pool
  close(): Promise<void>
}

export async function startTestDb(): Promise<TestDb> {
  const { PGlite } = await import('@electric-sql/pglite')
  const { PGLiteSocketServer } = await import('@electric-sql/pglite-socket')
  const db = await PGlite.create()
  const port = await freePort()
  const server = new PGLiteSocketServer({ db, host: '127.0.0.1', port, maxConnections: 10 })
  await server.start()
  const pool = createPool(`postgres://postgres@127.0.0.1:${port}/postgres`)

  let closing: Promise<void> | undefined
  const close = (): Promise<void> => {
    closing ??= (async () => {
      await pool.end()
      await server.stop()
      await db.close()
    })()
    return closing
  }

  try {
    await migrate(pool)
  } catch (err) {
    await close()
    throw err
  }
  return { pool, close }
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer()
    probe.once('error', reject)
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as AddressInfo
      probe.close(() => resolve(port))
    })
  })
}
