import type { Request } from 'express';
import type { Pool } from 'pg';
import type { Config } from './config.js';

export interface Ctx {
  config: Config;
  pool: () => Pool;
  fetch: typeof fetch;
}

export function ctxOf(req: Request): Ctx {
  return req.app.locals.ctx as Ctx;
}
