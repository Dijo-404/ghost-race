import express from 'express';
import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import { ApiError, errorHandler } from './errors.js';
import type { Ctx } from './ctx.js';

const okFetch = (async () => new Response('{"ok":true}', { status: 200 })) as typeof fetch;

function testCtx(overrides: Partial<Ctx> = {}): Ctx {
  return {
    config: loadConfig({}),
    pool: () => {
      throw new Error('no database in unit tests');
    },
    fetch: okFetch,
    ...overrides,
  };
}

describe('api app', () => {
  it('GET /api/health reports db, mirror, ghost and settlement flags', async () => {
    const app = await createApp(
      testCtx({
        pool: () => ({ query: async () => ({ rows: [] }) }) as never,
      }),
    );
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, version: '0.1.0', db: true, mirror: true, ghost: true, settlement: true });
  });

  it('GET /api/health reports db false when the pool throws', async () => {
    const app = await createApp(testCtx());
    const res = await request(app).get('/api/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: false, db: false, mirror: true });
  });

  it('unknown path returns the 404 error shape', async () => {
    const app = await createApp(testCtx());
    const res = await request(app).get('/api/nope');
    expect(res.status).toBe(404);
    expect(res.body.error).toEqual({
      code: 'NOT_FOUND',
      message: 'No route for GET /api/nope.',
      hint: 'Check the path against docs/contracts/api.md.',
    });
  });

  it('ApiError is rendered as code, message and hint', async () => {
    const app = express();
    app.get('/boom', () => {
      throw new ApiError(409, 'ENTRY_CLOSED', 'The entry window closed 3 s ago.', 'Wait for the next round.');
    });
    app.use(errorHandler);
    const res = await request(app).get('/boom');
    expect(res.status).toBe(409);
    expect(res.body).toEqual({
      error: {
        code: 'ENTRY_CLOSED',
        message: 'The entry window closed 3 s ago.',
        hint: 'Wait for the next round.',
      },
    });
  });

  it('unexpected errors hide details and return INTERNAL', async () => {
    const app = express();
    app.get('/crash', () => {
      throw new Error('secret detail');
    });
    app.use(errorHandler);
    const res = await request(app).get('/crash');
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(JSON.stringify(res.body)).not.toContain('secret detail');
  });
});
