import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { loadConfig } from './config.js';
import type { Ctx } from './ctx.js';

type Hit = { url: string; token: string | undefined };

const sample = {
  pair: 'WETH/USDC',
  samples: [{ ts: '2026-12-05T10:04:45Z', price: '3412.55', quoteId: 'q-1' }],
};

async function fakeSettlement(reply: (res: ServerResponse) => void = (res) => res.end(JSON.stringify(sample))) {
  const hits: Hit[] = [];
  const timers: NodeJS.Timeout[] = [];
  const server: Server = createServer((req: IncomingMessage, res: ServerResponse) => {
    hits.push({ url: req.url ?? '', token: req.headers['x-internal-token'] as string | undefined });
    timers.push(setTimeout(() => reply(res), 0));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    hits,
    close: () =>
      new Promise<void>((resolve) => {
        timers.forEach(clearTimeout);
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}

function appFor(url: string) {
  const ctx: Ctx = {
    config: loadConfig({ SETTLEMENT_URL: url, INTERNAL_TOKEN: 'test-token' }),
    pool: () => {
      throw new Error('unused');
    },
    fetch,
  };
  return createApp(ctx);
}

let clock = Date.UTC(2026, 11, 5, 10, 0, 0);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  // The route caches per process; moving the clock past 5 s keeps tests independent.
  clock += 60_000;
  vi.setSystemTime(clock);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('GET /api/prices', () => {
  it('returns pair and samples without quoteId', async () => {
    const fake = await fakeSettlement();
    try {
      const res = await request(await appFor(fake.url)).get('/api/prices?minutes=60');
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ pair: 'WETH/USDC', samples: [{ ts: '2026-12-05T10:04:45Z', price: '3412.55' }] });
      expect(res.body.samples.every((s: object) => !('quoteId' in s))).toBe(true);
    } finally {
      await fake.close();
    }
  });

  it.each(['0', '241', '1.5', 'abc'])('minutes=%s returns 422 INVALID_CHOICE', async (value) => {
    const fake = await fakeSettlement();
    try {
      const res = await request(await appFor(fake.url)).get(`/api/prices?minutes=${value}`);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe('INVALID_CHOICE');
      expect(fake.hits).toHaveLength(0);
    } finally {
      await fake.close();
    }
  });

  it('asks settlement for minutes=60 when the query is omitted', async () => {
    const fake = await fakeSettlement();
    try {
      await request(await appFor(fake.url)).get('/api/prices');
      expect(fake.hits[0]?.url).toBe('/internal/prices?minutes=60');
    } finally {
      await fake.close();
    }
  });

  it('sends the configured internal token to settlement', async () => {
    const fake = await fakeSettlement();
    try {
      await request(await appFor(fake.url)).get('/api/prices?minutes=30');
      expect(fake.hits[0]?.token).toBe('test-token');
      expect(fake.hits[0]?.url).toBe('/internal/prices?minutes=30');
    } finally {
      await fake.close();
    }
  });

  it('caches a response for 5 seconds per minutes value', async () => {
    const fake = await fakeSettlement();
    try {
      const app = await appFor(fake.url);
      await request(app).get('/api/prices?minutes=20');
      vi.setSystemTime(clock + 4_000);
      await request(app).get('/api/prices?minutes=20');
      expect(fake.hits).toHaveLength(1);
      vi.setSystemTime(clock + 5_000);
      await request(app).get('/api/prices?minutes=20');
      expect(fake.hits).toHaveLength(2);
    } finally {
      await fake.close();
    }
  });

  it.each([
    ['settlement is closed', async () => {
      const fake = await fakeSettlement();
      await fake.close();
      return fake.url;
    }],
    ['settlement returns 500', async () => {
      const fake = await fakeSettlement((res) => {
        res.statusCode = 500;
        res.end('{}');
      });
      return fake.url;
    }],
    ['settlement returns 401', async () => {
      const fake = await fakeSettlement((res) => {
        res.statusCode = 401;
        res.end('{}');
      });
      return fake.url;
    }],
    ['settlement returns a malformed body', async () => {
      const fake = await fakeSettlement((res) => res.end('{"pair":1}'));
      return fake.url;
    }],
  ])('returns 503 UPSTREAM_UNAVAILABLE when %s', async (_name, setup) => {
    const url = await setup();
    const res = await request(await appFor(url)).get('/api/prices?minutes=45');
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(res.body.error.hint).toBeTruthy();
  });

  it('returns 503 when settlement answers after 3 seconds', async () => {
    vi.useRealTimers();
    const fake = await fakeSettlement((res) => setTimeout(() => res.end(JSON.stringify(sample)), 3_500));
    try {
      const res = await request(await appFor(fake.url)).get('/api/prices?minutes=50');
      expect(res.status).toBe(503);
      expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    } finally {
      await fake.close();
    }
  }, 10_000);

  it('does not cache failures', async () => {
    let fail = true;
    const fake = await fakeSettlement((res) => {
      if (fail) {
        res.statusCode = 500;
        res.end('{}');
      } else {
        res.end(JSON.stringify(sample));
      }
    });
    try {
      const app = await appFor(fake.url);
      expect((await request(app).get('/api/prices?minutes=15')).status).toBe(503);
      fail = false;
      expect((await request(app).get('/api/prices?minutes=15')).status).toBe(200);
      expect(fake.hits).toHaveLength(2);
    } finally {
      await fake.close();
    }
  });
});

describe('loadConfig SETTLEMENT_URL', () => {
  it('defaults to the local settlement port', () => {
    expect(loadConfig({}).SETTLEMENT_URL).toBe('http://localhost:8002');
  });
});
