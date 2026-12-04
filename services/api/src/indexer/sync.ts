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

// Data errors (SQLSTATE class 22 and 23) reject one message; connection errors stay fatal and retry.
function isRowError(err: unknown): boolean {
  const code = (err as { code?: unknown }).code;
  return typeof code === 'string' && /^(22|23)/.test(code);
}

export async function applyPage(
  pool: Pool,
  env: ApplyEnv,
  topicId: string,
  page: MirrorMessage[],
  through = Math.max(...page.map((m) => m.sequence)),
): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('begin');
    for (const m of page) {
      if (m.bodyError !== undefined) {
        console.warn(`indexer: skipped ${topicId} #${m.sequence}: ${m.bodyError}`);
        continue;
      }
      const parsed = parseMessage(new TextEncoder().encode(JSON.stringify(m.body)));
      if (!parsed.ok) {
        console.warn(`indexer: skipped ${topicId} #${m.sequence}: ${parsed.reason}`);
        continue;
      }
      await client.query('savepoint m');
      try {
        const { note } = await applyMessage(client, env, m, parsed.message);
        if (note) console.warn(`indexer: ${topicId} #${m.sequence}: ${note}`);
        await client.query('release savepoint m');
      } catch (err) {
        if (!isRowError(err)) throw err;
        await client.query('rollback to savepoint m');
        console.warn(`indexer: skipped ${topicId} #${m.sequence}: ${String(err)}`);
      }
    }
    await client.query(
      'insert into cursor (topic_id, last_seq) values ($1, $2) on conflict (topic_id) do update set last_seq = greatest(cursor.last_seq, excluded.last_seq)',
      [topicId, through],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Topic sequence numbers are contiguous, so the cursor moves only over an unbroken run after it. A gap or repeat retries.
function checkPage(page: MirrorMessage[], after: number): void {
  let prev = after;
  for (const m of page) {
    if (m.sequence !== prev + 1) {
      throw new Error(`mirror page is not contiguous after #${after}: expected #${prev + 1}, got #${m.sequence}`);
    }
    prev = m.sequence;
  }
}

export async function syncTopic(ctx: Ctx, topicId: string, pageSize = PAGE_SIZE): Promise<number> {
  const pool = ctx.pool();
  const env = {
    teamAccounts: ctx.config.TEAM_ACCOUNTS,
    network: ctx.config.HEDERA_NETWORK,
    topics: { commits: ctx.config.TOPIC_COMMITS, rounds: ctx.config.TOPIC_ROUNDS, ledger: ctx.config.TOPIC_LEDGER },
  };
  let total = 0;
  for (;;) {
    const after = await cursorOf(pool, topicId);
    const page = await fetchTopicMessages(ctx.config.MIRROR_NODE_URL, topicId, {
      afterSequence: after,
      limit: pageSize,
      fetch: timedFetch(ctx),
    });
    if (page.length === 0) return total;
    checkPage(page, after);
    await applyPage(pool, env, topicId, page);
    total += page.length;
    if (page.length < pageSize) return total;
  }
}

export async function syncOnce(ctx: Ctx, pageSize = PAGE_SIZE): Promise<void> {
  let first: unknown;
  for (const topicId of topicsOf(ctx)) {
    try {
      await syncTopic(ctx, topicId, pageSize);
    } catch (err) {
      console.error(`indexer: ${topicId} stalled: ${String(err)}`);
      first ??= err;
    }
  }
  if (first !== undefined) throw first;
}
