import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../app.js';
import { loadConfig } from '../config.js';
import type { Ctx } from '../ctx.js';

const config = loadConfig({
  GHOST_URL: 'http://ghost.internal:8001',
  SETTLEMENT_URL: 'http://settlement.internal:8002',
  MIRROR_NODE_URL: 'https://mirror.test',
});

type Peer = (init?: RequestInit) => Response | Promise<Response>;

const hang: Peer = (init) =>
  new Promise((_, reject) => init?.signal?.addEventListener('abort', () => reject(init.signal?.reason)));

function fakeCtx(peers: { ghost?: Peer; settlement?: Peer; mirrorStatus?: number } = {}) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const up: Peer = () => new Response(JSON.stringify({ ok: true }), { status: 200 });
  const fetchFn = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    if (url.startsWith('https://mirror.test')) return new Response('{}', { status: peers.mirrorStatus ?? 200 });
    if (url.startsWith('http://ghost.internal:8001')) return (peers.ghost ?? up)(init);
    if (url.startsWith('http://settlement.internal:8002')) return (peers.settlement ?? up)(init);
    throw new Error(`unexpected ${url}`);
  }) as typeof fetch;
  const ctx: Ctx = {
    config,
    pool: () => ({ query: async () => ({ rows: [] }) }) as never,
    fetch: fetchFn,
  };
  return { ctx, calls };
}

async function health(ctx: Ctx) {
  const app = await createApp(ctx);
  return request(app).get('/api/health');
}

describe('GET /api/health', () => {
  it('reports ok true when db, mirror, ghost and settlement are all up', async () => {
    const { ctx, calls } = fakeCtx();
    const res = await health(ctx);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, version: '0.1.0', db: true, mirror: true, ghost: true, settlement: true });
    const peerCalls = calls.filter((c) => c.url.includes('/health') && !c.url.includes('mirror'));
    expect(peerCalls.map((c) => c.url).sort()).toEqual([
      'http://ghost.internal:8001/health',
      'http://settlement.internal:8002/health',
    ]);
  });

  it('keeps HTTP 200 but reports ok false when ghost is down', async () => {
    const { ctx } = fakeCtx({ ghost: () => new Response('{"ok":true}', { status: 503 }) });
    const res = await health(ctx);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: false, db: true, mirror: true, ghost: false, settlement: true });
  });

  it('reports settlement false when the peer hangs past the probe timeout', async () => {
    const { ctx, calls } = fakeCtx({ settlement: hang });
    const res = await health(ctx);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: false, ghost: true, settlement: false });
    const probe = calls.find((c) => c.url.startsWith('http://settlement.internal:8002'));
    expect(probe?.init?.signal).toBeInstanceOf(AbortSignal);
  }, 10_000);

  it('treats malformed peer responses as down', async () => {
    const { ctx } = fakeCtx({
      ghost: () => new Response('<html>oops</html>', { status: 200 }),
      settlement: () => new Response(JSON.stringify({ ok: 'yes' }), { status: 200 }),
    });
    const res = await health(ctx);
    expect(res.body).toMatchObject({ ok: false, ghost: false, settlement: false, db: true, mirror: true });
  });

  it('never forwards headers and refuses redirects on peer probes', async () => {
    const { ctx, calls } = fakeCtx();
    await health(ctx);
    const peerCalls = calls.filter((c) => c.url.includes('.internal'));
    expect(peerCalls).toHaveLength(2);
    for (const c of peerCalls) {
      expect(c.init?.redirect).toBe('error');
      expect(c.init?.headers).toBeUndefined();
      expect(c.init?.signal).toBeInstanceOf(AbortSignal);
    }
  });

  it('keeps ok false when the mirror is down even if the peers are up', async () => {
    const { ctx } = fakeCtx({ mirrorStatus: 500 });
    const res = await health(ctx);
    expect(res.body).toMatchObject({ ok: false, mirror: false, ghost: true, settlement: true });
  });
});
