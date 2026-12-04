import type { Pool } from 'pg';

export async function resetCache(pool: Pool): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    await client.query('truncate rounds, ledger');
    await client.query('update cursor set last_seq = 0');
    await client.query(
      "update fortunes set status = 'sealed', claim_json = null, reveal_seq = null, result_seq = null, close_quote = null, outcome = null",
    );
    await client.query('update picks set hcs_ts = null');
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}
