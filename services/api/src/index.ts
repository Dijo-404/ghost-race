import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { createApp } from './app.js';
import { loadConfig } from './config.js';

const config = loadConfig();
let pool: Pool | undefined;
const getPool = () => (pool ??= new Pool({ connectionString: config.DATABASE_URL }));

const ctx = { config, pool: getPool, fetch };
const app = await createApp(ctx);
const indexerPath = join(dirname(fileURLToPath(import.meta.url)), 'indexer', 'index.js');
if (existsSync(indexerPath)) {
  const mod: { start?: (c: typeof ctx) => unknown } = await import(pathToFileURL(indexerPath).href);
  await mod.start?.(ctx);
}
app.listen(config.API_PORT, () => {
  console.log(`ghost api listening on http://localhost:${config.API_PORT}/api`);
});
