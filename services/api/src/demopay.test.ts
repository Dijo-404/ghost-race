import express from 'express';
import request from 'supertest';
import { PrivateKey } from '@hashgraph/sdk';
import { payerSigner, type PaymentRequirements } from '@ghost/pay';
import { describe, expect, it, vi } from 'vitest';
import { createApp } from './app.js';
import { loadConfig, type Config } from './config.js';
import type { Ctx } from './ctx.js';
import { ApiError, errorHandler } from './errors.js';
import { demopayRouter, livePay, type Pay } from './routes/demopay.js';
import { NETWORK } from './x402.js';

const PAYER = '0.0.777';
const TX = '0.0.9@1764929110.000000000';
const ROUND: { id: string; opens_at: Date; void_reason: string | null } = {
  id: 'r-2026-12-05T10:05Z',
  opens_at: new Date('2026-12-05T10:05:00Z'),
  void_reason: null,
};

const enabledEnv = {
  DEMO_PAYER_ENABLED: 'true',
  PAYER_ACCOUNT_ID: PAYER,
  PAYER_PRIVATE_KEY: 'test-key',
  TEAM_ACCOUNTS: PAYER,
};

function fakeDb(round: typeof ROUND | null = ROUND) {
  const state = { round, kv: new Set<string>() };
  const inserts: unknown[][] = [];
  const query = vi.fn(async (sql: string, params: unknown[] = []) => {
    if (sql.includes('from rounds')) return { rows: state.round ? [state.round] : [] };
    if (sql.includes('insert into picks')) {
      const tx = params[3] as string;
      if (inserts.some((p) => p[3] === tx)) throw Object.assign(new Error('duplicate key'), { code: '23505' });
      inserts.push(params);
      return { rows: [] };
    }
    if (sql.includes('from picks')) {
      const taken = inserts.some((p) => p[0] === params[0] && p[1] === params[1]);
      return { rows: taken ? [{ '?column?': 1 }] : [] };
    }
    if (sql.includes('from kv')) return { rows: state.kv.has(params[0] as string) ? [{ value: 'void_round' }] : [] };
    throw new Error(`unexpected sql: ${sql}`);
  });
  return { pool: () => ({ query }) as never, query, inserts, state };
}

function appWith(
  opts: {
    env?: Record<string, string>;
    config?: Config;
    pay?: Pay;
    now?: Date;
    clock?: () => Date;
    round?: typeof ROUND | null;
    fetch?: typeof fetch;
  } = {},
) {
  const db = fakeDb(opts.round === undefined ? ROUND : opts.round);
  const ctx: Ctx = {
    config: opts.config ?? loadConfig(opts.env ?? enabledEnv),
    pool: db.pool,
    fetch: opts.fetch ?? ((() => Promise.reject(new Error('no network'))) as typeof fetch),
  };
  const pay: Pay = opts.pay ?? vi.fn(async () => ({ settled: true, paymentTx: TX }));
  const now = opts.now ?? new Date(ROUND.opens_at.getTime() + 10_000);
  const clock = opts.clock ?? (() => now);
  const app = express();
  app.use(express.json());
  app.locals.ctx = ctx;
  app.use('/api', demopayRouter({ pay, clock }));
  app.use((req, _res, next) => {
    next(new ApiError(404, 'NOT_FOUND', `No route for ${req.method} ${req.path}.`, 'Check the path against docs/contracts/api.md.'));
  });
  app.use(errorHandler);
  return { app, db, pay: pay as ReturnType<typeof vi.fn> };
}

const post = (app: express.Express, body: Record<string, unknown>) => request(app).post('/api/demo/pick').send(body);

describe('POST /api/demo/pick', () => {
  it('returns 404 NOT_FOUND with no payment or insert when disabled', async () => {
    const { app, db, pay } = appWith({ env: {} });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
    expect(pay).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
    expect(db.query).not.toHaveBeenCalled();
  });

  it('is served by the app when disabled', async () => {
    const ctx: Ctx = {
      config: loadConfig({}),
      pool: () => {
        throw new Error('no database');
      },
      fetch: (() => Promise.reject(new Error('no network'))) as typeof fetch,
    };
    const app = await createApp(ctx);
    const res = await request(app).post('/api/demo/pick').send({ choice: 'UP' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('rejects a choice other than UP or DOWN before paying', async () => {
    const { app, pay, db } = appWith();
    const res = await post(app, { choice: 'LEFT' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_CHOICE');
    expect(pay).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });

  it('rejects a player other than the payer before paying', async () => {
    const { app, pay } = appWith();
    const res = await post(app, { choice: 'UP', player: '0.0.123456' });
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_PLAYER');
    expect(pay).not.toHaveBeenCalled();
  });

  it('accepts the payer as player', async () => {
    const { app } = appWith();
    const res = await post(app, { choice: 'UP', player: PAYER });
    expect(res.status).toBe(200);
  });

  it('returns 404 ROUND_NOT_FOUND when no round has opened', async () => {
    const { app, pay } = appWith({ round: null });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('ROUND_NOT_FOUND');
    expect(pay).not.toHaveBeenCalled();
  });

  it('returns 409 ENTRY_CLOSED outside the window without paying', async () => {
    const { app, pay, db } = appWith({ now: new Date(ROUND.opens_at.getTime() + 61_000) });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.message).toBe('The entry window closed 1 s ago.');
    expect(pay).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });

  it('returns 409 ENTRY_CLOSED with a refund hint and records the late pick when the window closes during payment', async () => {
    const opens = ROUND.opens_at.getTime();
    let t = new Date(opens + 10_000);
    const pay = vi.fn(async () => {
      t = new Date(opens + 61_000);
      return { settled: true, paymentTx: TX };
    });
    const { app, db } = appWith({ pay, clock: () => t });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.message).toBe('The entry window closed 1 s ago.');
    expect(res.body.error.hint).toMatch(/refund/);
    expect(db.inserts).toHaveLength(1);
    expect((db.inserts[0] as string[])[4]).toBe(new Date(opens + 61_000).toISOString());
  });

  it('returns 402 PAYMENT_NOT_SETTLED without inserting', async () => {
    const pay = vi.fn(async () => ({ settled: false, paymentTx: null }));
    const { app, db } = appWith({ pay });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_NOT_SETTLED');
    expect(db.inserts).toEqual([]);
  });

  it('returns 503 UPSTREAM_UNAVAILABLE when the facilitator call rejects', async () => {
    const pay = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    const { app, db } = appWith({ pay });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(db.inserts).toEqual([]);
  });

  it('logs and returns 500 without a retry hint when a settled payment carries no valid transaction ID', async () => {
    const pay = vi.fn(async () => ({ settled: true, paymentTx: 'not-a-tx' }));
    const { app, db } = appWith({ pay });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.hint).toMatch(/Do not retry/);
    expect(db.inserts).toEqual([]);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({ event: 'demo_paid_unrecorded', reason: 'invalid_tx', round_id: ROUND.id, payer: PAYER, payment_tx: 'not-a-tx' }),
    );
  });

  it('logs and returns 500 without a retry hint when a settled insert fails', async () => {
    const { app, db } = appWith();
    db.query
      .mockResolvedValueOnce({ rows: [ROUND] })
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [] })
      .mockRejectedValueOnce(new Error('connection terminated'));
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('INTERNAL');
    expect(res.body.error.hint).toMatch(/Do not retry/);
    expect(log).toHaveBeenCalledWith(
      JSON.stringify({
        event: 'demo_paid_unrecorded',
        reason: 'insert_failed',
        round_id: ROUND.id,
        payer: PAYER,
        payment_tx: TX,
        error: 'connection terminated',
      }),
    );
  });

  it('records the pick for the payer on success', async () => {
    const { app, db, pay } = appWith();
    const res = await post(app, { choice: 'DOWN' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pick: { id: ROUND.id, player: PAYER, choice: 'DOWN', paymentTx: TX } });
    expect(pay).toHaveBeenCalledWith(expect.anything(), expect.stringMatching(/\/api\/demo\/pick$/));
    expect(db.inserts).toHaveLength(1);
    const [roundId, player, choice, tx, paidAt] = db.inserts[0] as string[];
    expect(roundId).toBe(ROUND.id);
    expect(player).toBe(PAYER);
    expect(choice).toBe('DOWN');
    expect(tx).toMatch(/^0\.0\.\d+@\d+\.\d{9}$/);
    expect(paidAt).toBe(new Date(ROUND.opens_at.getTime() + 10_000).toISOString());
  });

  it('refuses a second demo pick by the payer in the same round before paying', async () => {
    const { app, db, pay } = appWith();
    expect((await post(app, { choice: 'UP' })).status).toBe(200);
    const second = await post(app, { choice: 'DOWN' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('ALREADY_PICKED');
    expect(second.body.error.message).toBe('The payer already has a demo pick in this round.');
    expect(pay).toHaveBeenCalledTimes(1);
    expect(db.inserts).toHaveLength(1);
  });

  it('lets only one of two concurrent demo picks in a round pay', async () => {
    const { app, db, pay } = appWith();
    const [a, b] = await Promise.all([post(app, { choice: 'UP' }), post(app, { choice: 'UP' })]);
    expect([a.status, b.status].sort()).toEqual([200, 409]);
    expect([a, b].find((r) => r.status === 409)?.body.error.code).toBe('ALREADY_PICKED');
    expect(pay).toHaveBeenCalledTimes(1);
    expect(db.inserts).toHaveLength(1);
  });

  it('returns 409 PAYMENT_REPLAYED, not ALREADY_PICKED, when the settled payment is already recorded in this round', async () => {
    const { app, db, pay } = appWith();
    db.inserts.push([ROUND.id, '0.0.1', 'UP', TX, null]);
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(pay).toHaveBeenCalledTimes(1);
    expect(db.inserts).toHaveLength(1);
  });

  it('refuses a void round before paying', async () => {
    const { app, pay, db } = appWith({ round: { ...ROUND, void_reason: 'ghost_paused' } });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(res.body.error.message).toBe('The round is void, so it takes no entries.');
    expect(pay).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });

  it('refuses a round settlement marked refund-needed before paying', async () => {
    const { app, pay, db } = appWith();
    db.state.kv.add(`refund-needed:${ROUND.id}`);
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('ENTRY_CLOSED');
    expect(pay).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });

  it('returns 409 PAYMENT_REPLAYED when the same payment is used in another round', async () => {
    const { app, db, pay } = appWith();
    expect((await post(app, { choice: 'UP' })).status).toBe(200);
    db.state.round = { ...ROUND, id: 'r-next' };
    const second = await post(app, { choice: 'UP' });
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('PAYMENT_REPLAYED');
    expect(pay).toHaveBeenCalledTimes(2);
    expect(db.inserts).toHaveLength(1);
  });
});

describe('loadConfig demo payer', () => {
  const base = { DEMO_PAYER_ENABLED: 'true', PAYER_ACCOUNT_ID: PAYER, PAYER_PRIVATE_KEY: 'k', TEAM_ACCOUNTS: PAYER };

  it('is disabled by default with no payer configured', () => {
    const cfg = loadConfig({});
    expect(cfg.DEMO_PAYER_ENABLED).toBe(false);
    expect(cfg.ENTRY_WINDOW_SECONDS).toBe(60);
  });

  it('throws naming PAYER_ACCOUNT_ID when the payer is not in TEAM_ACCOUNTS', () => {
    expect(() => loadConfig({ ...base, TEAM_ACCOUNTS: '0.0.1' })).toThrow(/PAYER_ACCOUNT_ID/);
  });

  it('throws naming PAYER_PRIVATE_KEY when the key is empty', () => {
    expect(() => loadConfig({ ...base, PAYER_PRIVATE_KEY: '' })).toThrow(/PAYER_PRIVATE_KEY/);
  });

  it('throws naming PAYER_ACCOUNT_ID when the payer ID is empty', () => {
    expect(() => loadConfig({ ...base, PAYER_ACCOUNT_ID: '' })).toThrow(/PAYER_ACCOUNT_ID/);
  });

  it('accepts a complete enabled payer', () => {
    expect(loadConfig(base).PAYER_ACCOUNT_ID).toBe(PAYER);
  });
});

const FEE = '0.0.7162784';
const SIGNER_KEY = PrivateKey.generateECDSA().toStringDer();

// Answers /supported with the fee payer and /settle with a settled reply. Records each settle body.
function facilitatorFake() {
  const bodies: { paymentRequirements: Record<string, unknown>; paymentPayload: unknown }[] = [];
  const fetchFn = vi.fn(async (input: URL | string, init?: RequestInit) => {
    if (String(input).endsWith('/supported')) {
      return Response.json({ kinds: [{ scheme: 'exact', network: NETWORK, extra: { feePayer: FEE } }] });
    }
    bodies.push(JSON.parse(String(init?.body)));
    return Response.json({ success: true, transaction: TX, network: NETWORK, payer: FEE });
  });
  return { fetch: fetchFn as unknown as typeof fetch, bodies };
}

// Stands in for the server payer: signs the requirements it is given, with a throwaway key.
function fakeSigner(over: Partial<PaymentRequirements> = {}) {
  const sign = payerSigner({ payer: '0.0.555', key: SIGNER_KEY });
  return vi.fn(async (req: PaymentRequirements) => sign({ ...req, ...over }));
}

describe('POST /api/demo/pick through the live pay path', () => {
  it('signs for the entry fee, settles through the facilitator and records the pick for the payer', async () => {
    const fac = facilitatorFake();
    const signer = fakeSigner();
    const { app, db } = appWith({ pay: livePay(() => signer), fetch: fac.fetch });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ pick: { id: ROUND.id, player: PAYER, choice: 'UP', paymentTx: TX } });
    expect(signer).toHaveBeenCalledWith(
      expect.objectContaining({
        payTo: loadConfig(enabledEnv).GHOST_ACCOUNT_ID,
        amount: loadConfig(enabledEnv).ENTRY_FEE_TINYBAR,
        x402Version: 2,
        resource: { url: expect.stringMatching(/\/api\/demo\/pick$/) },
      }),
    );
    expect(fac.bodies).toHaveLength(1);
    expect(fac.bodies[0]?.paymentRequirements).toMatchObject({ payTo: loadConfig(enabledEnv).GHOST_ACCOUNT_ID, extra: { feePayer: FEE } });
    expect(db.inserts).toHaveLength(1);
  });

  it('answers 402 PAYMENT_NOT_SETTLED without calling settle when the signed transfer pays another account', async () => {
    const fac = facilitatorFake();
    const { app, db } = appWith({ pay: livePay(() => fakeSigner({ payTo: '0.0.777' })), fetch: fac.fetch });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(402);
    expect(res.body.error.code).toBe('PAYMENT_NOT_SETTLED');
    expect(fac.bodies).toEqual([]);
    expect(db.inserts).toEqual([]);
  });

  it('answers 503 and takes no payment when the payer key is not configured', async () => {
    const config = { ...loadConfig(enabledEnv), PAYER_PRIVATE_KEY: '' };
    const pay = vi.fn(async () => ({ settled: true, paymentTx: TX }));
    const { app, db } = appWith({ config, pay });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(pay).not.toHaveBeenCalled();
    expect(db.query).not.toHaveBeenCalled();
  });

  it('answers 503 and records nothing when the payer key is raw hex, which the signer refuses', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fac = facilitatorFake();
    const config = loadConfig({ ...enabledEnv, PAYER_PRIVATE_KEY: 'ab'.repeat(32) });
    const { app, db } = appWith({ config, pay: livePay(), fetch: fac.fetch });
    const res = await post(app, { choice: 'UP' });
    expect(res.status).toBe(503);
    expect(res.body.error.code).toBe('UPSTREAM_UNAVAILABLE');
    expect(res.body.error.message).toBe('The demo payer is not configured.');
    expect(fac.fetch).not.toHaveBeenCalled();
    expect(fac.bodies).toEqual([]);
    expect(db.query).not.toHaveBeenCalled();
    expect(db.inserts).toEqual([]);
  });
});
