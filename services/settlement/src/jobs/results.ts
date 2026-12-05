import type { Pool } from 'pg'
import { fetchMessageBySequence } from '@ghost/protocol/mirror'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import type { Message, RaceId, ResultMessage, VoidReason } from '@ghost/protocol/types'
import { getKv, setKv } from '@ghost/store/kv'
import { listPicksForRound, setPickOutcome } from '@ghost/store/picks'
import type { PicksRow, RoundsRow } from '@ghost/store'
import { z } from 'zod'
import type { Job } from '../ctx.js'
import { ghostFromContext, type GhostClient } from '../ghostclient.js'
import { createHcsPublisher, type HcsPublisher } from '../hcs.js'
import type { Logger } from '../log.js'
import { runScheduler, scheduleFor, type Lease } from '../rounds.js'
import { claimKv, PUBLISH_LIMIT_MS, type Claim } from './picks.js'
import {
  buildRaceResult,
  buildVoidResult,
  settleMessage,
  type PickInput,
  type Settle,
} from '../scoring.js'

const POLL_SECONDS = 10
const VOID_REASONS: VoidReason[] = ['quote_unavailable', 'duplicate_commit', 'ghost_paused', 'missing_reveal']
const REFUND_OUTCOMES = ['player_beats_ghost', 'void']
const FREE_PREFIX = 'free-'
const quoteSchema = z.object({ price: z.string() })
const planSchema = z.object({ dir: z.enum(['UP', 'DOWN', 'FLAT']), pUp: z.number().min(0).max(1) })

// Stored before anything is published, so a retry sends the same messages.
interface Decision {
  result: ResultMessage
  resultSent: boolean
  settles: Array<{ pick: string; settle: Settle }>
}

// The round fields decide() reads. A round voided before any commit has no rounds row, so its view is built from its id.
type RoundView = Pick<RoundsRow, 'id' | 'closes_at' | 'void_reason' | 'reveal_seq' | 'open_quote' | 'close_quote' | 'plan'>

export interface ResultStore {
  closedUnscored(now: Date): Promise<RoundsRow[]>
  // refund-needed ids with no rounds row: the indexer makes rows only from commit, quote, reveal or result messages.
  unrowedRefunds(): Promise<string[]>
  // Paid picks with no pick message and no outcome yet.
  unposted(): Promise<PicksRow[]>
  picks(roundId: string): Promise<PicksRow[]>
  refundOwed(): Promise<PicksRow[]>
  setOutcome(id: string, outcome: string, refundTx: string | null): Promise<void>
  getKv<T = unknown>(key: string): Promise<T | null>
  setKv(key: string, value: unknown): Promise<void>
  // Insert-if-absent: returns the value that won, so picks.ts and this job agree on one decision per pick.
  claim(key: string, value: Claim): Promise<{ inserted: boolean; value: Claim }>
}

export interface ResultDeps {
  store: ResultStore
  hcs: { publish(topic: 'rounds', message: Message): Promise<unknown> }
  ghost: Pick<GhostClient, 'refund'>
  // Consensus timestamp of the reveal message at this sequence, null while the mirror lacks it.
  revealAt: (sequence: string) => Promise<string | null>
  entryFeeTinybar: string
  clock: () => Date
  log: Pick<Logger, 'warn' | 'error'>
}

const scoredKey = (roundId: string) => `scored:${roundId}`
const decidedKey = (roundId: string) => `decided:${roundId}`
const rejectedKey = (pickId: string) => `pick-rejected:${pickId}`
const sentKey = (pickId: string) => `pick-sent:${pickId}`
const claimKey = (pickId: string) => `pick-claim:${pickId}`
const isFree = (pick: PicksRow) => pick.payment_tx.startsWith(FREE_PREFIX)

function consensusMs(timestamp: string): number {
  const [seconds, nanos = '0'] = timestamp.split('.')
  return Number(seconds) * 1000 + Math.floor(Number(`0.${nanos}`) * 1000)
}

export async function scorePoll(deps: ResultDeps): Promise<void> {
  const now = deps.clock()
  for (const pick of await deps.store.unposted()) {
    try {
      await lateRefund(deps, pick, now)
    } catch (err) {
      deps.log.error('late refund failed', { round: pick.round_id, pick: pick.id, error: errorText(err) })
    }
  }
  const rounds: RoundView[] = await deps.store.closedUnscored(now)
  for (const id of await deps.store.unrowedRefunds()) {
    const view = await unrowedView(deps, id, now)
    if (view) rounds.push(view)
  }
  for (const round of rounds) {
    try {
      await scoreRound(deps, round, now)
    } catch (err) {
      deps.log.error('round scoring failed', { round: round.id, error: errorText(err) })
    }
  }
  for (const pick of await deps.store.refundOwed()) {
    try {
      await refundPick(deps, pick)
    } catch (err) {
      deps.log.error('refund failed', { round: pick.round_id, pick: pick.id, error: errorText(err) })
    }
  }
}

async function unrowedView(deps: ResultDeps, id: string, now: Date): Promise<RoundView | null> {
  let closeAt: Date
  try {
    closeAt = scheduleFor(id as RaceId).closeAt
  } catch {
    deps.log.warn('refund-needed key is not a round id', { key: id })
    return null
  }
  if (closeAt.getTime() > now.getTime() || (await deps.store.getKv(scoredKey(id)))) return null
  return { id, closes_at: closeAt, void_reason: null, reveal_seq: null, open_quote: null, close_quote: null, plan: null }
}

async function scoreRound(deps: ResultDeps, round: RoundView, now: Date): Promise<void> {
  const id = round.id as RaceId
  const closeMs = round.closes_at.getTime()
  const picks: PicksRow[] = []
  const players = new Set<string>()
  for (const pick of await deps.store.picks(id)) {
    if (pick.outcome === 'late') continue
    if (pick.hcs_seq === null) {
      // A rejected pick never gets its pick message, so it cannot stall the round.
      if (await deps.store.getKv(rejectedKey(pick.id))) continue
      // A pick without its pick message may still turn out late, so the round waits for it until the reveal grace ends.
      if (now.getTime() < closeMs + REVEAL_GRACE_SECONDS * 1000) return
      // Past the grace the pick is late, unless picks.ts already claimed a publish: then the round waits for its seq, up to the publish limit.
      if (await deps.store.getKv(sentKey(pick.id))) return
      const claimed = (await deps.store.claim(claimKey(pick.id), 'late')).value
      if (claimed === 'publish' && now.getTime() < closeMs + REVEAL_GRACE_SECONDS * 1000 + PUBLISH_LIMIT_MS) return
      deps.log.warn('pick unposted after reveal grace, left out of the result', { round: id, pick: pick.id })
      continue
    }
    if (players.has(pick.player_account)) {
      // shortcut: the refund endpoint is idempotent per (round, account), so a second pick by the same player shares one refund tx
      deps.log.warn('player has more than one pick in round', { round: id, player: pick.player_account })
    }
    players.add(pick.player_account)
    picks.push(pick)
  }

  let decision = await deps.store.getKv<Decision>(decidedKey(id))
  if (!decision) {
    const built = await decide(deps, round, id, picks, now)
    if (!built) return
    decision = {
      result: built.result,
      resultSent: false,
      settles: picks.map((pick, i) => ({ pick: pick.id, settle: built.settles[i]! })),
    }
    await deps.store.setKv(decidedKey(id), decision)
  }

  // shortcut: a crash between the result publish and its marker sends the result twice, no transaction spans HCS and the database
  if (!decision.resultSent) {
    await deps.hcs.publish('rounds', decision.result)
    decision = { ...decision, resultSent: true }
    await deps.store.setKv(decidedKey(id), decision)
  }

  for (const { pick, settle } of decision.settles) {
    const row = picks.find((p) => p.id === pick)
    if (!row || row.outcome !== null) continue
    const refundable = REFUND_OUTCOMES.includes(settle.outcome)
    // Refund settles wait for phase B, which publishes them with the refund tx. A free pick has no tx to cite: protocol.md allows refundTx only for a paid refund.
    if (refundable && isFree(row)) deps.log.warn('free pick has no refund, settle not published', { round: id, pick })
    else if (!refundable) await deps.hcs.publish('rounds', settleMessage(settle))
    // shortcut: a crash between a settle publish and its outcome write repeats that one settle, no transaction spans HCS and the database
    await deps.store.setOutcome(pick, settle.outcome, null)
  }
  await deps.store.setKv(scoredKey(id), true)
}

async function decide(
  deps: ResultDeps,
  round: RoundView,
  id: RaceId,
  picks: PicksRow[],
  now: Date,
): Promise<{ result: ResultMessage; settles: Settle[] } | null> {
  const inputs: PickInput[] = picks.map((pick) => ({ player: pick.player_account, choice: pick.choice }))
  // rounds.ts only flags the refund; the void result is published here, once.
  const needed = await deps.store.getKv<{ reason?: unknown }>(`refund-needed:${id}`)
  if (needed) {
    const reason = VOID_REASONS.find((known) => known === needed.reason)
    if (!reason) {
      deps.log.warn('refund-needed has no known void reason', { round: id })
      return null
    }
    return buildVoidResult({ id, reason, picks: inputs })
  }
  if (round.void_reason === 'duplicate_commit') return buildVoidResult({ id, reason: 'duplicate_commit', picks: inputs })

  const closeMs = round.closes_at.getTime()
  const graceEndMs = closeMs + REVEAL_GRACE_SECONDS * 1000
  if (round.reveal_seq !== null) {
    const revealTs = await deps.revealAt(String(round.reveal_seq))
    if (revealTs === null) return null
    // Verify rule 4: the reveal counts only when its consensus time is after close and within the grace.
    const revealMs = consensusMs(revealTs)
    if (revealMs > closeMs && revealMs <= graceEndMs) {
      const open = quoteSchema.safeParse(round.open_quote)
      const close = quoteSchema.safeParse(round.close_quote)
      const plan = planSchema.safeParse(round.plan)
      if (!open.success || !close.success || !plan.success) return null
      return buildRaceResult({
        id,
        openPrice: open.data.price,
        closePrice: close.data.price,
        dir: plan.data.dir,
        pUp: plan.data.pUp,
        picks: inputs,
      })
    }
  }

  if (now.getTime() >= graceEndMs) {
    return buildVoidResult({ id, reason: 'missing_reveal', picks: inputs })
  }
  return null
}

async function refundPick(deps: ResultDeps, pick: PicksRow): Promise<void> {
  if (pick.outcome !== 'player_beats_ghost' && pick.outcome !== 'void') return
  if (isFree(pick)) return
  if (!(await deps.store.getKv(scoredKey(pick.round_id)))) return

  const { tx } = await deps.ghost.refund({
    roundId: pick.round_id,
    account: pick.player_account,
    amountTinybar: deps.entryFeeTinybar,
    reason: pick.outcome === 'void' ? 'void_round' : 'player_beats_ghost',
  })
  await deps.hcs.publish(
    'rounds',
    settleMessage({
      v: 1,
      type: 'settle',
      id: pick.round_id as RaceId,
      player: pick.player_account,
      outcome: pick.outcome,
      refundTx: tx,
    }),
  )
  await deps.store.setOutcome(pick.id, pick.outcome, tx)
}

// Runs before scoring: an unposted pick past the grace is late, gets no settle, and is refunded alone, so a failing refund never holds a round.
// The late claim is the same kv key picks.ts checks before it publishes, so a pick is either published or late, never both.
// shortcut: a publish still in flight at the limit, or a pick sent but never marked (crash), is refunded and also on the Mirror; alert on the error log and reconcile by hand
async function lateRefund(deps: ResultDeps, pick: PicksRow, now: Date): Promise<void> {
  const closeMs = scheduleFor(pick.round_id as RaceId).closeAt.getTime()
  if (now.getTime() < closeMs + REVEAL_GRACE_SECONDS * 1000) return
  if (await deps.store.getKv(rejectedKey(pick.id))) return
  if (await deps.store.getKv(sentKey(pick.id))) return
  const claim = await deps.store.claim(claimKey(pick.id), 'late')
  if (claim.value === 'publish') {
    if (now.getTime() < closeMs + REVEAL_GRACE_SECONDS * 1000 + PUBLISH_LIMIT_MS) return
    deps.log.error('publish claim never produced a pick message, pick left late', { round: pick.round_id, pick: pick.id })
  } else {
    deps.log.warn('pick unposted after reveal grace, late', { round: pick.round_id, pick: pick.id })
  }
  if (isFree(pick)) {
    await deps.store.setOutcome(pick.id, 'late', null)
    return
  }
  // Same kv key as picks.ts, so a late refund is paid once whichever job gets there first.
  const refundKey = `pick-refund:${pick.id}`
  let tx = await deps.store.getKv<string>(refundKey)
  if (!tx) {
    tx = (
      await deps.ghost.refund({
        roundId: pick.round_id,
        account: pick.player_account,
        amountTinybar: deps.entryFeeTinybar,
        reason: 'late_entry',
      })
    ).tx
    await deps.store.setKv(refundKey, tx)
  }
  await deps.store.setOutcome(pick.id, 'late', tx)
}

function sqlStore(pool: Pool): ResultStore {
  return {
    async closedUnscored(now) {
      const { rows } = await pool.query<RoundsRow>(
        `select * from rounds r where r.closes_at <= $1
           and not exists (select 1 from kv where kv.key = 'scored:' || r.id) order by r.closes_at`,
        [now],
      )
      return rows
    },
    async unrowedRefunds() {
      const { rows } = await pool.query<{ id: string }>(
        `select substr(key, 15) as id from kv where key like 'refund-needed:%'
           and not exists (select 1 from rounds r where r.id = substr(kv.key, 15))`,
      )
      return rows.map((row) => row.id)
    },
    async unposted() {
      const { rows } = await pool.query<PicksRow>(
        `select * from picks where hcs_seq is null and outcome is null and refund_tx is null order by id`,
      )
      return rows
    },
    async refundOwed() {
      const { rows } = await pool.query<PicksRow>(
        `select * from picks where refund_tx is null and outcome in ($1, $2) and payment_tx not like $3 order by id`,
        [...REFUND_OUTCOMES, `${FREE_PREFIX}%`],
      )
      return rows
    },
    picks: (roundId) => listPicksForRound(pool, roundId),
    setOutcome: (id, outcome, refundTx) => setPickOutcome(pool, id, outcome, refundTx),
    getKv: <T = unknown>(key: string) => getKv<T>(pool, key),
    setKv: (key, value) => setKv(pool, key, value),
    claim: (key, value) => claimKv(pool, key, value),
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

// Session-level lock on its own key, so two settlement processes never publish the same result twice.
async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext('ghost-race-results')) as ok",
    )
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

// reveal_seq is a sequence on the commits topic, where the ghost publishes reveals.
export function revealLookup(config: { MIRROR_NODE_URL: string; TOPIC_COMMITS: string }, fetchFn: typeof fetch) {
  return async (sequence: string): Promise<string | null> =>
    (await fetchMessageBySequence(config.MIRROR_NODE_URL, config.TOPIC_COMMITS, Number(sequence), { fetch: fetchFn }))
      ?.consensusTimestamp ?? null
}

const results: Job = {
  name: 'results',
  async start(ctx) {
    let hcs: HcsPublisher | undefined
    let ghost: GhostClient | undefined
    let last = Number.NEGATIVE_INFINITY

    return runScheduler({
      log: ctx.log,
      lock: () => tryLock(ctx.pool()),
      tick: async () => {
        const now = ctx.clock().getTime()
        if (now - last < POLL_SECONDS * 1000) return
        last = now
        hcs ??= createHcsPublisher(ctx.config)
        ghost ??= ghostFromContext(ctx)
        await scorePoll({
          store: sqlStore(ctx.pool()),
          hcs,
          ghost,
          revealAt: revealLookup(ctx.config, ctx.fetch),
          entryFeeTinybar: ctx.config.ENTRY_FEE_TINYBAR,
          clock: ctx.clock,
          log: ctx.log,
        })
      },
    })
  },
}

export default results
