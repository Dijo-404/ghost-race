import { buildVerifyInput, fetchTopicMessages, type MirrorMessage } from '@ghost/protocol/mirror';
import { verifyRound, type ConsensusMessage } from '@ghost/protocol/verify';
import type { Ctx } from './ctx.js';
import { ApiError } from './errors.js';
import { hcsRef } from './ref.js';

const FORTUNE_ID = /^f-[0-9a-f]{8}$/;
const CACHE_MS = 60_000;
const READ_TIMEOUT_MS = 15_000;
const topicCache = new WeakMap<Ctx, { expiresAt: number; topics: Promise<[MirrorMessage[], MirrorMessage[]]> }>();

function readTopics(ctx: Ctx) {
  const cached = topicCache.get(ctx);
  if (cached && cached.expiresAt > Date.now()) return cached.topics;

  const signal = AbortSignal.timeout(READ_TIMEOUT_MS);
  const fetchWithDeadline: typeof fetch = (input) => ctx.fetch(input, { signal });
  const read = async (topic: string) => {
    const messages = await fetchTopicMessages(ctx.config.MIRROR_NODE_URL, topic, { fetch: fetchWithDeadline });
    return messages.filter(({ body }) => {
      const id = (body as { id?: unknown } | null)?.id;
      return typeof id === 'string' && FORTUNE_ID.test(id);
    });
  };
  const topics = Promise.all([read(ctx.config.TOPIC_COMMITS), read(ctx.config.TOPIC_ROUNDS)]).catch(() => {
    topicCache.delete(ctx);
    throw new ApiError(503, 'UPSTREAM_UNAVAILABLE', 'The fortune history could not be read from the Mirror Node.', 'Try again in a few seconds.');
  });
  topicCache.set(ctx, { expiresAt: Date.now() + CACHE_MS, topics });
  return topics;
}

export async function historicalFortune(ctx: Ctx, id: string) {
  if (!FORTUNE_ID.test(id)) return null;
  // Only known sales can trigger a historical read. This path never restores a payable row.
  const sale = await ctx.pool().query("select 1 from ledger where ref = $1 and kind = 'revenue' and source = 'fortune' limit 1", [id]);
  if (!sale.rowCount) return null;

  const [commits, rounds] = await readTopics(ctx);
  const input = buildVerifyInput(commits, rounds, id);
  const [commit] = input.commits;
  if (!commit || input.commits.length !== 1 || commit.message.game !== 'fortune') return null;

  const ref = ({ ref }: ConsensusMessage<unknown>) => hcsRef(ref.topicId, ref.sequence, ref.consensusTimestamp, ctx.config.HEDERA_NETWORK);
  const base = { id, deadline: commit.message.closesAt, commit: ref(commit) };
  const result = input.result;
  if (result?.message.status === 'void') return { ...base, state: 'void', reveal: null, outcome: null };

  const savedReveal = input.reveal;
  if (savedReveal?.message.game !== 'fortune') return { ...base, state: 'sealed', reveal: null, outcome: null };

  const { rules } = await verifyRound(input);
  if (rules.some((rule) => !rule.ok && rule.rule !== 'quotes_match_result')) {
    return { ...base, state: 'sealed', reveal: null, outcome: null };
  }

  const { plan, salt } = savedReveal.message;
  const quote = input.quotes.find(({ message }) => message.phase === 'close');
  const outcome = quote && result && 'hit' in result.message && rules.some((rule) => rule.rule === 'quotes_match_result' && rule.ok)
    ? {
        hit: result.message.hit,
        price: result.message.price,
        closeQuote: { price: result.message.price, quoteId: quote.message.quoteId, ref: ref(quote) },
        ref: ref(result),
      }
    : null;
  return { ...base, state: 'revealed', reveal: { plan, salt, ref: ref(savedReveal) }, outcome };
}
