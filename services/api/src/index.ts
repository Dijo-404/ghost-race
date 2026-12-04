import { Pool } from 'pg';
import { migrate } from '@ghost/store/migrate';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { start } from './indexer/index.js';

const config = loadConfig();
let pool: Pool | undefined;
const getPool = () => (pool ??= new Pool({ connectionString: config.DATABASE_URL }));

const ctx = { config, pool: getPool, fetch };
const app = await createApp(ctx);
await migrate(getPool());
console.log('schema applied');
start(ctx);
app.listen(config.API_PORT, () => {
  console.log(`ghost api listening on http://localhost:${config.API_PORT}/api`);
});
