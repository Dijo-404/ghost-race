import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import cors from 'cors';
import express, { type Router } from 'express';
import { errorHandler, ApiError } from './errors.js';
import type { Ctx } from './ctx.js';

const routesDir = join(dirname(fileURLToPath(import.meta.url)), 'routes');

function isRouter(value: unknown): value is Router {
  return typeof value === 'function' && 'use' in value && 'get' in value;
}

async function discoverRouters(): Promise<Router[]> {
  const files = readdirSync(routesDir)
    .filter((f) => /\.(ts|js)$/.test(f) && !f.endsWith('.d.ts') && !f.includes('.test.'))
    .sort();
  const routers: Router[] = [];
  for (const file of files) {
    const mod: { default?: unknown } = await import(pathToFileURL(join(routesDir, file)).href);
    if (isRouter(mod.default)) routers.push(mod.default);
  }
  return routers;
}

export async function createApp(ctx: Ctx) {
  const app = express();
  app.locals.ctx = ctx;
  app.disable('x-powered-by');
  app.use(cors({ origin: ctx.config.CORS_ORIGIN }));
  app.use(express.json());

  const api = express.Router();
  for (const router of await discoverRouters()) api.use(router);
  app.use('/api', api);

  app.use((req, _res, next) => {
    next(
      new ApiError(
        404,
        'NOT_FOUND',
        `No route for ${req.method} ${req.path}.`,
        'Check the path against docs/contracts/api.md.',
      ),
    );
  });
  app.use(errorHandler);
  return app;
}
