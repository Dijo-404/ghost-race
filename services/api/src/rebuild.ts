import { Pool } from 'pg';
import { migrate } from '@ghost/store/migrate';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';
import { resetCache } from './indexer/reset.js';
import { syncOnce } from './indexer/sync.js';

if (!process.argv.includes('--yes')) {
  console.error('rebuild clears rounds and ledger and replays HCS from sequence 1. Re-run with --yes to confirm.');
  process.exit(1);
}

const config = loadConfig();
const pool = new Pool({ connectionString: config.DATABASE_URL });
const ctx: Ctx = { config, pool: () => pool, fetch };

// Stop the api first: its running indexer would write into the rows being cleared.
try {
  await migrate(pool);
  await resetCache(pool);
  await syncOnce(ctx);
  console.log('rebuild complete');
} catch (err) {
  console.error(`rebuild failed: ${String(err)}`);
  process.exitCode = 1;
} finally {
  await pool.end();
}
