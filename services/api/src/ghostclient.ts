import { z } from 'zod';
import type { Ctx } from './ctx.js';
import { fetchReveal as readReveal } from './ref.js';

const TIMEOUT_MS = 5000;

const sealedSchema = z.object({
  id: z.string(),
  commitment: z.string(),
  topicId: z.string(),
  sequence: z.number().int(),
  consensusTimestamp: z.string(),
  deadline: z.iso.datetime(),
});

export type Sealed = z.infer<typeof sealedSchema>;

export interface SealRequest {
  id: string;
  buyer?: string;
  paymentTx: string;
  horizonSeconds: number;
}

export interface RefundRequest {
  roundId: string;
  account: string;
  amountTinybar: string;
  reason: 'fortune_seal_failed';
}

async function post(ctx: Ctx, path: string, body: unknown): Promise<unknown> {
  const res = await ctx.fetch(`${ctx.config.GHOST_URL}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-internal-token': ctx.config.INTERNAL_TOKEN },
    body: JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`ghost ${path} answered ${res.status}`);
  return res.json();
}

export async function sealFortune(ctx: Ctx, req: SealRequest): Promise<Sealed> {
  const parsed = sealedSchema.safeParse(await post(ctx, '/fortunes', req));
  if (!parsed.success || parsed.data.id !== req.id) {
    throw new Error('ghost returned a malformed or mismatched seal');
  }
  return parsed.data;
}

export async function requestRefund(ctx: Ctx, req: RefundRequest): Promise<void> {
  await post(ctx, '/refunds', req);
}

export function fetchReveal(ctx: Ctx, topicId: string, sequence: number, id: string) {
  return readReveal(
    { mirrorUrl: ctx.config.MIRROR_NODE_URL, fetch: ctx.fetch, network: ctx.config.HEDERA_NETWORK },
    topicId,
    sequence,
    id,
  );
}
