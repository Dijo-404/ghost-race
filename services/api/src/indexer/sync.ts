import type { Pool } from 'pg';
import { parseMessage } from '@ghost/protocol/messages';
import { fetchTopicMessages, type MirrorMessage } from '@ghost/protocol/mirror';
import type { Ctx } from '../ctx.js';
import { applyMessage, type ApplyEnv } from './apply.js';

export const PAGE_SIZE = 100;
const PAGE_TIMEOUT_MS = 10_000;

export function topicsOf(ctx: Ctx): string[] {
  return [ctx.config.TOPIC_COMMITS, ctx.config.TOPIC_ROUNDS, ctx.config.TOPIC_LEDGER];
}

function timedFetch(ctx: Ctx): typeof fetch {
  return (input, init) =>
    ctx.fetch(input, { ...init, redirect: 'error', signal: AbortSignal.timeout(PAGE_TIMEOUT_MS) });
}

async function cursorOf(pool: Pool, topicId: string): Promise<number> {
  const { rows } = await pool.query<{ last_seq: string }>('select last_seq from cursor where topic_id = $1', [topicId]);
  return Number(rows[0]?.last_seq ?? 0);
}

export async function applyPage(pool: Pool, env: ApplyEnv, topicId: string, page: MirrorMessage[]): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const m of page) {
      const parsed = parseMessage(new TextEncoder().encode(JSON.stringify(m.body)));
      if (!parsed.ok) {
        console.warn(`indexer: skipped ${topicId} #${m.sequence}: ${parsed.reason}`);
        continue;
      }
      const { note } = await applyMessage(client, env, m, parsed.message);
      if (note) console.warn(`indexer: ${topicId} #${m.sequence}: ${note}`);
    }
    const last = Math.max(...page.map((m) => m.sequence));
    await client.query(
      'insert into cursor (topic_id, last_seq) values ($1, $2) on conflict (topic_id) do update set last_seq = greatest(cursor.last_seq, excluded.last_seq)',
      [topicId, last],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export async function syncTopic(ctx: Ctx, topicId: string): Promise<number> {
  const pool = ctx.pool();
  const env = { teamAccounts: ctx.config.TEAM_ACCOUNTS };
  let total = 0;
  for (;;) {
    const page = await fetchTopicMessages(ctx.config.MIRROR_NODE_URL, topicId, {
      afterSequence: await cursorOf(pool, topicId),
      limit: PAGE_SIZE,
      fetch: timedFetch(ctx),
    });
    if (page.length === 0) return total;
    await applyPage(pool, env, topicId, page);
    total += page.length;
    if (page.length < PAGE_SIZE) return total;
  }
}

export async function syncOnce(ctx: Ctx): Promise<void> {
  for (const topicId of topicsOf(ctx)) await syncTopic(ctx, topicId);
}
