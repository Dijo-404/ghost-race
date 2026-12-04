import type { Pool } from 'pg'

export async function getCursor(pool: Pool, topicId: string): Promise<string> {
  const { rows } = await pool.query<{ last_seq: string }>('select last_seq from cursor where topic_id = $1', [topicId])
  return rows[0]?.last_seq ?? '0'
}

export async function setCursor(pool: Pool, topicId: string, lastSeq: string): Promise<void> {
  await pool.query(
    'insert into cursor (topic_id, last_seq) values ($1, $2) on conflict (topic_id) do update set last_seq = greatest(cursor.last_seq, excluded.last_seq)',
    [topicId, lastSeq],
  )
}
