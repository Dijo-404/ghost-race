import { describe, expect, it, vi } from 'vitest';
import { loadConfig } from './config.js';
import { ApiError } from './errors.js';
import { encodeHeader, feePayer, NETWORK, paymentRequirements, settle } from './x402.js';

const config = loadConfig({});
const FEE = '0.0.7162784';
const TX = '0.0.5@1764929110.000000001';
const PAY = encodeHeader({ x402Version: 2, accepted: {}, payload: { transaction: 'AAAA' } });

const json = (body: unknown, status = 200) => vi.fn(async () => Response.json(body, { status }));
const reqs = () => paymentRequirements('entry', config, FEE);

describe('feePayer', () => {
  it('reads the hedera:testnet fee payer from GET /supported', async () => {
    const fetchFn = json({ kinds: [{ scheme: 'exact', network: NETWORK, extra: { feePayer: FEE } }] });
    expect(await feePayer(fetchFn as unknown as typeof fetch, 'https://fac.test/x')).toBe(FEE);
    expect(String((fetchFn.mock.calls[0] as unknown as [URL])[0])).toBe('https://fac.test/x/supported');
  });

  it.each([
    ['no hedera kind', { kinds: [{ scheme: 'exact', network: 'eip155:80002', extra: { feePayer: FEE } }] }],
    ['missing feePayer', { kinds: [{ scheme: 'exact', network: NETWORK }] }],
    ['feePayer not an account id', { kinds: [{ scheme: 'exact', network: NETWORK, extra: { feePayer: 'x' } }] }],
    ['no kinds array', { signers: {} }],
  ])('refuses with 503 on %s', async (_label, body) => {
    await expect(feePayer(json(body) as unknown as typeof fetch, 'https://fac.test')).rejects.toMatchObject({
      status: 503,
      code: 'UPSTREAM_UNAVAILABLE',
    });
  });

  it('refuses with 503 when the facilitator answers 5xx', async () => {
    await expect(feePayer(json({}, 502) as unknown as typeof fetch, 'https://fac.test')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('settle', () => {
  it('posts the v2 body with the decoded payload and requirements', async () => {
    const fetchFn = json({ success: true, transaction: TX, network: NETWORK, payer: '0.0.123456' });
    const paid = await settle(fetchFn as unknown as typeof fetch, 'https://fac.test', PAY, reqs());
    expect(paid).toEqual({ txId: TX, payer: '0.0.123456', amountTinybar: config.ENTRY_FEE_TINYBAR });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://fac.test/settle');
    expect(JSON.parse(String(init.body))).toEqual({
      x402Version: 2,
      paymentPayload: { x402Version: 2, accepted: {}, payload: { transaction: 'AAAA' } },
      paymentRequirements: reqs(),
    });
  });

  it.each([
    ['not base64 JSON', 'not json!'],
    ['a JSON scalar', encodeHeader(5)],
  ])('refuses %s with 402 and never calls the facilitator', async (_label, header) => {
    const fetchFn = json({ success: true, transaction: TX });
    await expect(settle(fetchFn as unknown as typeof fetch, 'https://fac.test', header, reqs())).rejects.toMatchObject({
      status: 402,
      code: 'PAYMENT_NOT_SETTLED',
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it('reads the transaction id from the scheme-spec field name transactionId', async () => {
    const fetchFn = json({ success: true, transactionId: TX, network: NETWORK });
    expect(await settle(fetchFn as unknown as typeof fetch, 'https://fac.test', PAY, reqs())).toMatchObject({ txId: TX });
  });

  it('records no payer when the facilitator reports the fee payer, which is not the account that paid', async () => {
    const fetchFn = json({ success: true, transaction: TX, network: NETWORK, payer: FEE });
    expect(await settle(fetchFn as unknown as typeof fetch, 'https://fac.test', PAY, reqs())).toMatchObject({ payer: null });
  });

  it.each([
    ['a payer that is not an account id', 'facilitator'],
    ['a missing payer', undefined],
  ])('records no payer for %s', async (_label, payer) => {
    const fetchFn = json({ success: true, transaction: TX, network: NETWORK, payer });
    expect(await settle(fetchFn as unknown as typeof fetch, 'https://fac.test', PAY, reqs())).toMatchObject({ payer: null });
  });

  it('answers 500 with a do-not-retry hint when settled reply names another network', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = json({ success: true, transaction: TX, network: 'eip155:80002' });
    await expect(settle(fetchFn as unknown as typeof fetch, 'https://fac.test', PAY, reqs())).rejects.toMatchObject({
      status: 500,
      code: 'INTERNAL',
      hint: expect.stringContaining('Do not retry'),
    });
  });

  it.each([
    ['no transaction id', { success: true }],
    ['a malformed transaction id', { success: true, transaction: 'tx-1' }],
  ])('answers 500 with a do-not-retry hint for a settled reply with %s', async (_label, reply) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const fetchFn = json(reply);
    const err = await settle(fetchFn as unknown as typeof fetch, 'https://fac.test', PAY, reqs()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect(err).toMatchObject({ status: 500, code: 'INTERNAL' });
    expect((err as ApiError).hint).toContain('Do not retry');
  });
});

describe('paymentRequirements', () => {
  it('uses the v2 field names and HBAR asset 0.0.0', () => {
    expect(reqs()).toEqual({
      scheme: 'exact',
      network: 'hedera:testnet',
      asset: '0.0.0',
      payTo: config.GHOST_ACCOUNT_ID,
      amount: config.ENTRY_FEE_TINYBAR,
      maxTimeoutSeconds: 60,
      extra: { feePayer: FEE },
    });
  });
});
