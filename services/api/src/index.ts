import { Pool } from 'pg';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
let pool: Pool | undefined;
const getPool = () => (pool ??= new Pool({ connectionString: config.DATABASE_URL }));

const app = await createApp({ config, pool: getPool, fetch });
app.listen(config.API_PORT, () => {
  console.log(`ghost api listening on http://localhost:${config.API_PORT}/api`);
});
