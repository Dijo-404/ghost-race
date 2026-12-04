import type { Pool } from 'pg'

export async function getKv<T = unknown>(pool: Pool, key: string): Promise<T | null> {
  const { rows } = await pool.query<{ value: T }>('select value from kv where key = $1', [key])
  return rows[0]?.value ?? null
}

export async function setKv(pool: Pool, key: string, value: unknown): Promise<void> {
  await pool.query(
    'insert into kv (key, value) values ($1, $2) on conflict (key) do update set value = excluded.value, updated_at = now()',
    [key, JSON.stringify(value)],
  )
}
