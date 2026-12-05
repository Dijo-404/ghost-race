import { decodePayment, type Decoded } from '@ghost/pay';
import type { Config } from './config.js';
import { ApiError } from './errors.js';

export type Kind = 'entry' | 'fortune';

export interface Requirements {
  scheme: 'exact';
  network: string;
  asset: '0.0.0';
  payTo: string;
  amount: string;
  maxTimeoutSeconds: 60;
  extra: { feePayer: string };
}

export interface Settled {
  txId: string;
  payer: string;
  amountTinybar: string;
}

// Confirmed from the facilitator's GET /supported on 2026-12-04, see docs/x402.md
export const NETWORK = 'hedera:testnet';
export const HBAR = '0.0.0';

const TX_ID = /^0\.0\.\d+@\d+\.\d{9}$/;
const ACCOUNT = /^0\.0\.\d+$/;
const FEE_PAYER = ACCOUNT;

export function parseX402Enabled(env: NodeJS.ProcessEnv): boolean {
  const value = env.X402_ENABLED;
  if (value === undefined || value === '') {
    if (env.NODE_ENV === 'production') {
      throw new Error('X402_ENABLED must be set to "true" or "false" in production.');
    }
    return false;
  }
  if (value === 'true') return true;
  if (value === 'false') return false;
  throw new Error(`X402_ENABLED must be "true" or "false", got "${value}".`);
}

export function paymentRequirements(kind: Kind, config: Config, feePayer: string): Requirements {
  return {
    scheme: 'exact',
    network: NETWORK,
    asset: HBAR,
    payTo: config.GHOST_ACCOUNT_ID,
    amount: kind === 'entry' ? config.ENTRY_FEE_TINYBAR : config.FORTUNE_FEE_TINYBAR,
    maxTimeoutSeconds: 60,
    extra: { feePayer },
  };
}

export const encodeHeader = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64');

const notSettled = () =>
  new ApiError(
    402,
    'PAYMENT_NOT_SETTLED',
    'The facilitator did not settle this payment.',
    'Send a new payment for the amount in the 402 body and retry.',
  );

const unavailable = () =>
  new ApiError(
    503,
    'UPSTREAM_UNAVAILABLE',
    'The payment facilitator did not answer in time.',
    'Retry in a few seconds.',
  );

function endpoint(facilitatorUrl: string, path: string): URL {
  const base = facilitatorUrl.endsWith('/') ? facilitatorUrl : facilitatorUrl + '/';
  return new URL(path, base);
}

// Runs one facilitator call and gives up after timeoutMs, with the request aborted.
async function call(
  fetchFn: typeof fetch,
  url: URL,
  init: { method: 'GET' } | { method: 'POST'; body: string },
  timeoutMs: number,
): Promise<unknown> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(unavailable());
    }, timeoutMs);
  });
  const run = async (): Promise<{ status: number; ok: boolean; json: unknown; detail: string }> => {
    const res = await fetchFn(url, {
      ...init,
      headers: init.method === 'POST' ? { 'content-type': 'application/json' } : undefined,
      signal: controller.signal,
    });
    return {
      status: res.status,
      ok: res.ok,
      json: res.ok ? await res.json() : undefined,
      detail: res.ok ? '' : (await res.text().catch(() => '')).slice(0, 400),
    };
  };
  try {
    const res = await Promise.race([run(), timedOut]);
    if (res.status >= 400 && res.status < 500) {
      console.warn(`facilitator ${url.pathname} answered ${res.status}: ${res.detail}`);
      throw notSettled();
    }
    if (!res.ok) throw unavailable();
    return res.json;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
}

// The fee payer goes into every requirement, so a bad or missing one fails closed before any 402 is sent.
export async function feePayer(fetchFn: typeof fetch, facilitatorUrl: string, timeoutMs = 5000): Promise<string> {
  const body = (await call(fetchFn, endpoint(facilitatorUrl, 'supported'), { method: 'GET' }, timeoutMs)) as {
    kinds?: unknown;
  };
  const kinds = Array.isArray(body?.kinds) ? body.kinds : [];
  const kind = kinds.find(
    (k: { scheme?: unknown; network?: unknown }) => k?.scheme === 'exact' && k?.network === NETWORK,
  ) as { extra?: { feePayer?: unknown } } | undefined;
  const payer = kind?.extra?.feePayer;
  if (typeof payer !== 'string' || !FEE_PAYER.test(payer)) throw unavailable();
  return payer;
}

export async function settle(
  fetchFn: typeof fetch,
  facilitatorUrl: string,
  header: string,
  requirements: Requirements,
  timeoutMs = 5000,
): Promise<Settled> {
  let paymentPayload: unknown;
  let decoded: Decoded;
  try {
    paymentPayload = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
    decoded = decodePayment(header);
  } catch {
    throw notSettled();
  }
  if (typeof paymentPayload !== 'object' || paymentPayload === null) throw notSettled();
  // The facilitator settles whatever the signed transfer says, so it must pay the account and amount we asked for, on our network and fee payer.
  if (
    decoded.payee !== requirements.payTo ||
    decoded.amountTinybar !== requirements.amount ||
    decoded.network !== requirements.network ||
    decoded.feePayer !== requirements.extra.feePayer
  ) {
    console.warn(
      `payment refused before settle: payee ${decoded.payee} amount ${decoded.amountTinybar} network ${decoded.network} feePayer ${decoded.feePayer}, wanted ${requirements.payTo} ${requirements.amount} ${requirements.network} ${requirements.extra.feePayer}`,
    );
    throw notSettled();
  }

  const body = (await call(
    fetchFn,
    endpoint(facilitatorUrl, 'settle'),
    {
      method: 'POST',
      body: JSON.stringify({ x402Version: 2, paymentPayload, paymentRequirements: requirements }),
    },
    timeoutMs,
  )) as { success?: unknown; transaction?: unknown; transactionId?: unknown; network?: unknown };
  if (body?.success !== true) {
    console.warn(`facilitator /settle returned success false: ${JSON.stringify(body).slice(0, 400)}`);
    throw notSettled();
  }
  // The facilitator has taken the money from here on, so no branch may answer with a retry hint.
  const txId = body.transaction ?? body.transactionId;
  if (typeof txId !== 'string' || !TX_ID.test(txId) || (body.network !== undefined && body.network !== requirements.network)) {
    console.error(JSON.stringify({ event: 'settled_unreadable', payee: requirements.payTo, amount: requirements.amount }));
    throw new ApiError(
      500,
      'INTERNAL',
      'The payment settled but its transaction could not be read.',
      'Do not retry: the payer was charged. The operator must match the settled_unreadable log entry.',
    );
  }
  // The reply's payer is the fee payer under the scheme spec, so the player is the debit in the signed transfer.
  return { txId, payer: decoded.payer, amountTinybar: requirements.amount };
}
