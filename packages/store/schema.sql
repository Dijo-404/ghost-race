-- Shared cache. HCS is the source of truth; every row can be rebuilt from the Mirror Node.
-- Writers are named per table or column: "indexer" = services/api indexer.

create table if not exists rounds (
  id            text primary key,
  opens_at      timestamptz not null,
  closes_at     timestamptz not null,
  status        text not null default 'sealed',
  commit_seq    bigint,
  commit_ts     text,
  open_quote    jsonb,
  close_quote   jsonb,
  move_bps      integer,
  ghost_dir     text,
  ghost_pup     numeric,
  brier         numeric,
  result        text,
  void_reason   text,
  reveal_seq    bigint,
  result_seq    bigint,
  result_ts     text,
  plan          jsonb,
  swap_tx       text,
  swap_error    text
);

create table if not exists picks (
  id              bigserial primary key,
  round_id        text not null,
  player_account  text not null,
  choice          text not null check (choice in ('UP', 'DOWN')),
  payment_tx      text not null unique,
  paid_at         text,
  hcs_ts          text,
  created_at      timestamptz not null default now(),
  hcs_seq         bigint,
  outcome         text,
  refund_tx       text,
  ledger_seq      bigint
);
create index if not exists picks_round on picks (round_id);
create index if not exists picks_pending on picks (round_id) where hcs_seq is null;

create table if not exists fortunes (
  id             text primary key,
  buyer_account  text,
  payment_tx     text unique,
  created_at     timestamptz not null default now(),
  commit_seq     bigint,
  commit_ts      text,
  deadline       timestamptz,
  status         text not null default 'sealed',
  claim_json     jsonb,
  reveal_seq     bigint,
  result_seq     bigint,
  close_quote    jsonb,
  outcome        text
);

create table if not exists pending_refunds (
  id               bigserial primary key,
  payment_tx       text not null unique,
  payer            text,
  amount_tinybar   numeric not null,
  ref              text not null,
  reason           text not null check (reason in ('fortune_seal_failed')),
  status           text not null default 'pending' check (status in ('pending', 'done')),
  attempts         integer not null default 0,
  last_error       text,
  next_attempt_at  timestamptz not null default now(),
  created_at       timestamptz not null default now(),
  done_at          timestamptz
);
create index if not exists pending_refunds_due on pending_refunds (next_attempt_at) where status = 'pending';

create table if not exists ledger (
  seq               bigint primary key,
  consensus_ts      text not null,
  kind              text not null,
  source            text not null,
  amount_tinybar    numeric not null,
  unit              text not null default 'tinybar',
  counterparty      text,
  payee             text,
  tx                text,
  ref               text,
  is_team           boolean not null default false
);

create table if not exists cursor (
  topic_id  text primary key,
  last_seq  bigint not null default 0
);

create table if not exists kv (
  key         text primary key,
  value       jsonb not null,
  updated_at  timestamptz not null default now()
);

-- Column ownership
--   rounds, ledger, cursor ........ indexer only
--   kv ............................ settlement (scheduler recovery, guardrail daily spend)
--   picks: round_id..payment_tx ... api (insert on paid pick)
--   picks: hcs_seq..ledger_seq .... settlement (update)
--   fortunes: id, buyer_account, payment_tx, commit_seq, commit_ts, deadline ... api (insert on paid purchase)
--   fortunes: status, claim_json, reveal_seq, close_quote, outcome ............. indexer
--   pending_refunds: all columns .. api (insert, failed attempt); settlement (retry, done)
-- The ghost vault (salts, plans) is NOT here; it lives in the ghost service's own database.
