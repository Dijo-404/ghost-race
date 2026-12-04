import type { PoolClient } from 'pg';
import { ROUND_SECONDS } from '@ghost/protocol/constants';
import type {
  CommitMessage,
  FortuneQuoteMessage,
  FortuneResultMessage,
  LedgerMessage,
  Message,
  QuoteMessage,
  RaceQuoteMessage,
  RaceResultMessage,
  ResultMessage,
  RevealMessage,
  VoidResultMessage,
} from '@ghost/protocol/types';
import type { MirrorMessage } from '@ghost/protocol/mirror';
import { hcsRef, type Network } from '../ref.js';

export type Db = Pick<PoolClient, 'query'>;

export type TopicKind = 'commits' | 'rounds' | 'ledger';

const KIND_TYPES: Record<TopicKind, readonly Message['type'][]> = {
  commits: ['commit', 'reveal'],
  rounds: ['quote', 'pick', 'result', 'settle'],
  ledger: ['ledger'],
};

export interface ApplyEnv {
  teamAccounts: string[];
  network: Network;
  topics: Record<TopicKind, string>;
}

export interface ApplyResult {
  applied: boolean;
  note?: string;
}

export function priceOf(amountOut: string): string {
  const padded = amountOut.padStart(7, '0');
  const whole = padded.slice(0, -6).replace(/^0+(?=\d)/, '');
  const frac = padded.slice(-6).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
}

function roundOpensAt(id: string): string {
  return `${id.slice(2).replace('Z', ':00Z')}`;
}

function roundClosesAt(opensAt: string): string {
  return new Date(Date.parse(opensAt) + ROUND_SECONDS * 1000).toISOString();
}

async function ensureRound(db: Db, id: string): Promise<void> {
  const opensAt = roundOpensAt(id);
  await db.query('insert into rounds (id, opens_at, closes_at) values ($1, $2, $3) on conflict (id) do nothing', [
    id,
    opensAt,
    roundClosesAt(opensAt),
  ]);
}

function quoteValue(m: MirrorMessage, msg: QuoteMessage, network: Network): string {
  return JSON.stringify({
    price: priceOf(msg.amountOut),
    quoteId: msg.quoteId,
    ref: hcsRef(m.topicId, m.sequence, m.consensusTimestamp, network),
  });
}

async function applyCommit(db: Db, m: MirrorMessage, msg: CommitMessage): Promise<ApplyResult> {
  if (msg.game === 'fortune') {
    const { rowCount } = await db.query(
      "update fortunes set status = case when status = 'void' then status else 'sealed' end where id = $1 and status <> 'revealed'",
      [msg.id],
    );
    return rowCount ? { applied: true } : { applied: false, note: `no fortune row for ${msg.id}` };
  }
  await db.query(
    `insert into rounds (id, opens_at, closes_at, commit_seq, commit_ts) values ($1, $2, $3, $4, $5)
     on conflict (id) do update set
       void_reason = case when rounds.commit_seq is not null and rounds.commit_seq <> excluded.commit_seq
         then 'duplicate_commit' else rounds.void_reason end,
       opens_at = case when rounds.commit_seq is null then excluded.opens_at else rounds.opens_at end,
       closes_at = case when rounds.commit_seq is null then excluded.closes_at else rounds.closes_at end,
       commit_ts = coalesce(rounds.commit_ts, excluded.commit_ts),
       commit_seq = coalesce(rounds.commit_seq, excluded.commit_seq)`,
    [msg.id, msg.opensAt, msg.closesAt, m.sequence, m.consensusTimestamp],
  );
  await db.query(
    `update rounds set result = 'void', move_bps = null, ghost_dir = null, brier = null
     where id = $1 and void_reason = 'duplicate_commit' and result is not null`,
    [msg.id],
  );
  return { applied: true };
}

async function applyReveal(db: Db, m: MirrorMessage, msg: RevealMessage): Promise<ApplyResult> {
  if (msg.game === 'fortune') {
    const { rowCount } = await db.query(
      "update fortunes set status = case when status = 'void' then status else 'revealed' end, claim_json = $2, reveal_seq = $3 where id = $1 and (reveal_seq is null or reveal_seq = $3)",
      [msg.id, JSON.stringify(msg.plan), m.sequence],
    );
    return rowCount ? { applied: true } : { applied: false, note: `no fortune row for ${msg.id}` };
  }
  await ensureRound(db, msg.id);
  await db.query(
    'update rounds set reveal_seq = $2, plan = $3, ghost_pup = $4, swap_tx = $5, swap_error = $6 where id = $1 and (reveal_seq is null or reveal_seq = $2)',
    [msg.id, m.sequence, JSON.stringify(msg.plan), msg.plan.pUp, msg.swapTx, msg.swapError],
  );
  return { applied: true };
}

async function applyQuote(db: Db, m: MirrorMessage, msg: QuoteMessage, network: Network): Promise<ApplyResult> {
  if (msg.id.startsWith('f-')) {
    const fortune = msg as FortuneQuoteMessage;
    const { rowCount } = await db.query(
      "update fortunes set close_quote = $2 where id = $1 and (close_quote is null or (close_quote->'ref'->>'sequence')::bigint >= $3)",
      [fortune.id, quoteValue(m, msg, network), m.sequence],
    );
    return rowCount ? { applied: true } : { applied: false, note: `no fortune row for ${fortune.id}` };
  }
  const race = msg as RaceQuoteMessage;
  await ensureRound(db, race.id);
  const column = race.phase === 'open' ? 'open_quote' : 'close_quote';
  await db.query(`update rounds set ${column} = $2 where id = $1 and (${column} is null or (${column}->'ref'->>'sequence')::bigint >= $3)`, [
    race.id,
    quoteValue(m, race, network),
    m.sequence,
  ]);
  return { applied: true };
}

async function applyResult(db: Db, m: MirrorMessage, msg: ResultMessage): Promise<ApplyResult> {
  if (msg.id.startsWith('f-')) {
    if (msg.status === 'void') {
      const { rowCount } = await db.query(
        "update fortunes set status = 'void', result_seq = $2 where id = $1 and (result_seq is null or result_seq = $2)",
        [msg.id, m.sequence],
      );
      return rowCount ? { applied: true } : { applied: false, note: `no fortune row for ${msg.id}` };
    }
    const fortune = msg as FortuneResultMessage;
    const { rowCount } = await db.query(
      'update fortunes set outcome = $2, result_seq = $3 where id = $1 and (result_seq is null or result_seq = $3)',
      [fortune.id, fortune.hit ? 'hit' : 'miss', m.sequence],
    );
    return rowCount ? { applied: true } : { applied: false, note: `no fortune row for ${fortune.id}` };
  }
  await ensureRound(db, msg.id);
  const race = msg as RaceResultMessage | VoidResultMessage;
  const ok = race.status === 'ok';
  await db.query(
    `update rounds set
       move_bps = case when rounds.void_reason is null then $2 else rounds.move_bps end,
       ghost_dir = case when rounds.void_reason is null then $3 else rounds.ghost_dir end,
       brier = case when rounds.void_reason is null then $4 else rounds.brier end,
       result = case when rounds.void_reason is null then $5 else 'void' end,
       void_reason = coalesce(rounds.void_reason, $6), result_seq = $7, result_ts = $8
     where id = $1 and (result_seq is null or result_seq = $7)`,
    [
      race.id,
      ok ? (race as RaceResultMessage).moveBps : null,
      ok ? (race as RaceResultMessage).ghostDir : null,
      ok ? (race as RaceResultMessage).brier : null,
      race.status,
      ok ? null : (race as VoidResultMessage).reason,
      m.sequence,
      m.consensusTimestamp,
    ],
  );
  return { applied: true };
}

async function applyLedger(db: Db, m: MirrorMessage, msg: LedgerMessage, env: ApplyEnv): Promise<ApplyResult> {
  const isTeam = msg.payer !== undefined && env.teamAccounts.includes(msg.payer);
  await db.query(
    `insert into ledger (seq, consensus_ts, kind, source, amount_tinybar, unit, counterparty, payee, tx, ref, is_team)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
     on conflict (seq) do update set consensus_ts = excluded.consensus_ts, kind = excluded.kind, source = excluded.source,
       amount_tinybar = excluded.amount_tinybar, unit = excluded.unit, counterparty = excluded.counterparty,
       payee = excluded.payee, tx = excluded.tx, ref = excluded.ref, is_team = excluded.is_team`,
    [
      m.sequence,
      m.consensusTimestamp,
      msg.kind,
      msg.source,
      msg.amount,
      msg.unit,
      msg.payer ?? null,
      msg.payee ?? null,
      msg.tx ?? null,
      msg.ref ?? null,
      isTeam,
    ],
  );
  return { applied: true };
}

export async function applyMessage(db: Db, env: ApplyEnv, m: MirrorMessage, msg: Message): Promise<ApplyResult> {
  const kind = (Object.keys(env.topics) as TopicKind[]).find((k) => env.topics[k] === m.topicId);
  if (kind === undefined || !KIND_TYPES[kind].includes(msg.type)) {
    return { applied: false, note: `${msg.type} is not carried by topic ${m.topicId}` };
  }
  switch (msg.type) {
    case 'commit':
      return applyCommit(db, m, msg);
    case 'reveal':
      return applyReveal(db, m, msg);
    case 'quote':
      return applyQuote(db, m, msg, env.network);
    case 'result':
      return applyResult(db, m, msg);
    case 'ledger':
      return applyLedger(db, m, msg, env);
    case 'pick': {
      await db.query('update picks set hcs_ts = $2 where payment_tx = $1', [msg.paymentTx, m.consensusTimestamp]);
      return { applied: true };
    }
    case 'settle':
      return { applied: false, note: 'settle is not indexed here' };
  }
}
