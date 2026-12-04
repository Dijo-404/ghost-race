import type { Config } from './config.js';
import { ApiError } from './errors.js';

export type Kind = 'entry' | 'fortune';

export interface Requirements {
  scheme: 'exact';
  network: string;
  asset: 'HBAR';
  payTo: string;
  maxAmountRequired: string;
  resource: string;
  maxTimeoutSeconds: 60;
}

export interface Settled {
  txId: string;
  payer: string | null;
  amountTinybar: string;
}

// shortcut: placeholder until the Hedera x402 workshop confirms the network ID, record it in docs/contracts/api.md and replace this
export const NETWORK = 'hedera-testnet';

const TX_ID = /^0\.0\.\d+@\d+\.\d{9}$/;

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

export function paymentRequirements(kind: Kind, config: Config, resource = ''): Requirements {
  return {
    scheme: 'exact',
    network: NETWORK,
    asset: 'HBAR',
    payTo: config.GHOST_ACCOUNT_ID,
    maxAmountRequired: kind === 'entry' ? config.ENTRY_FEE_TINYBAR : config.FORTUNE_FEE_TINYBAR,
    resource,
    maxTimeoutSeconds: 60,
  };
}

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

export async function settle(
  fetchFn: typeof fetch,
  facilitatorUrl: string,
  header: string,
  requirements: Requirements,
  timeoutMs = 5000,
): Promise<Settled> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      reject(unavailable());
    }, timeoutMs);
  });

  const run = async (): Promise<Settled> => {
    const base = facilitatorUrl.endsWith('/') ? facilitatorUrl : facilitatorUrl + '/';
    const res = await fetchFn(new URL('settle', base), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        x402Version: 1,
        paymentHeader: header,
        paymentRequirements: requirements,
      }),
      signal: controller.signal,
    });
    if (res.status >= 400 && res.status < 500) throw notSettled();
    if (!res.ok) throw unavailable();
    const body = (await res.json()) as {
      success?: unknown;
      transaction?: unknown;
      payer?: unknown;
    };
    if (body.success !== true) throw notSettled();
    if (typeof body.transaction !== 'string' || !TX_ID.test(body.transaction)) throw unavailable();
    return {
      txId: body.transaction,
      payer: typeof body.payer === 'string' ? body.payer : null,
      amountTinybar: requirements.maxAmountRequired,
    };
  };

  try {
    return await Promise.race([run(), timedOut]);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw unavailable();
  } finally {
    clearTimeout(timer);
  }
}
