import type { Pool } from 'pg'
import { fetchTopicMessages, type MirrorMessage } from '@ghost/protocol/mirror'
import type { ResultMessage } from '@ghost/protocol/types'
import { getKv, setKv } from '@ghost/store/kv'
import { listPicksForRound } from '@ghost/store/picks'
import type { PicksRow } from '@ghost/store'
import type { Config } from '../config.js'
import type { Job } from '../ctx.js'
import { ghostFromContext, type GhostClient } from '../ghostclient.js'
import { createHcsPublisher, type HcsPublisher } from '../hcs.js'
import type { Logger } from '../log.js'
import { runScheduler, type Lease } from '../rounds.js'

const POLL_MS = 15_000
const CURSOR_KEY = 'duplicates-cursor'
const PENDING_KEY = 'void-pending'

type VoidState = { status: 'pending' } | { status: 'sent'; sequence: number }
type Commit = { id: string; ghost: string }

export interface DuplicateStore {
  getKv<T = unknown>(key: string): Promise<T | null>
  setKv(key: string, value: unknown): Promise<void>
  picks(roundId: string): Promise<PicksRow[]>
  setRefund(pickId: string, refundTx: string): Promise<void>
}

export type DuplicateDeps = {
  store: DuplicateStore
  hcs: Pick<HcsPublisher, 'publish'>
  ghost: Pick<GhostClient, 'refund'>
  mirror: (topicId: string, afterSequence: number) => Promise<MirrorMessage[]>
  config: Pick<Config, 'TOPIC_COMMITS' | 'TOPIC_ROUNDS' | 'ENTRY_FEE_TINYBAR'>
  clock: () => Date
  log: Logger
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const scoredKey = (roundId: string) => `scored:${roundId}`
const voidKey = (roundId: string) => `void-sent:${roundId}`
const commitsKey = (commit: Commit) => `commits:${commit.id}:${commit.ghost}`
const isFree = (pick: PicksRow) => pick.payment_tx.startsWith('free-')

// Race commits only: a fortune commit cannot void a race round.
function raceCommit(body: unknown): Commit | null {
  const b = body as { type?: unknown; id?: unknown; ghost?: unknown } | null
  if (b?.type !== 'commit' || typeof b.id !== 'string' || !b.id.startsWith('r-')) return null
  if (typeof b.ghost !== 'string') return null
  return { id: b.id, ghost: b.ghost }
}

export function createDuplicates(deps: DuplicateDeps) {
  const { store, hcs, ghost, mirror, config, clock, log } = deps
  let nextPoll = 0

  // Returns the sequence of an existing void result for the round, if any.
  async function existingVoid(roundId: string): Promise<number | null> {
    const messages = await mirror(config.TOPIC_ROUNDS, 0)
    let found: number | null = null
    for (const m of messages) {
      const b = m.body as { type?: unknown; id?: unknown; status?: unknown } | null
      if (b?.type === 'result' && b.id === roundId && b.status === 'void') found = m.sequence
    }
    return found
  }

  // Publishes at most one void result; a restart with `pending` looks for it on the rounds topic first.
  async function publishVoid(roundId: string): Promise<void> {
    const key = voidKey(roundId)
    const state = await store.getKv<VoidState>(key)
    if (state?.status === 'sent') return
    const sequence = state?.status === 'pending' ? await existingVoid(roundId) : null
    if (sequence !== null) {
      await store.setKv(key, { status: 'sent', sequence })
      return
    }
    await store.setKv(key, { status: 'pending' })
    const message: ResultMessage = { v: 1, type: 'result', id: roundId as ResultMessage['id'], status: 'void', reason: 'duplicate_commit' }
    const receipt = await hcs.publish('rounds', message)
    await store.setKv(key, { status: 'sent', sequence: receipt.sequence })
  }

  // Each refund is recorded on its pick, so a retry never pays twice.
  async function refundPicks(roundId: string): Promise<void> {
    for (const pick of await store.picks(roundId)) {
      if (pick.outcome === 'late' || pick.refund_tx || isFree(pick)) continue
      const { tx } = await ghost.refund({
        roundId,
        account: pick.player_account,
        amountTinybar: config.ENTRY_FEE_TINYBAR,
        reason: 'void_round',
      })
      await store.setRefund(pick.id, tx)
    }
  }

  // Returns true once the round needs no more work.
  async function voidRound(roundId: string): Promise<boolean> {
    if (await store.getKv(scoredKey(roundId))) {
      log.warn('duplicate_after_result', { round: roundId })
      return true
    }
    await publishVoid(roundId)
    await refundPicks(roundId)
    return true
  }

  async function ingest(messages: MirrorMessage[]): Promise<Set<string>> {
    const duplicated = new Set<string>()
    for (const m of messages) {
      const commit = raceCommit(m.body)
      if (!commit) continue
      const key = commitsKey(commit)
      const sequences = (await store.getKv<number[]>(key)) ?? []
      if (!sequences.includes(m.sequence)) {
        sequences.push(m.sequence)
        await store.setKv(key, sequences)
      }
      if (sequences.length >= 2) duplicated.add(commit.id)
    }
    return duplicated
  }

  async function poll(): Promise<void> {
    const after = (await store.getKv<number>(CURSOR_KEY)) ?? 0
    const messages = await mirror(config.TOPIC_COMMITS, after)
    const duplicated = await ingest(messages)
    if (messages.length > 0) await store.setKv(CURSOR_KEY, messages[messages.length - 1]!.sequence)

    const pending = new Set([...(await store.getKv<string[]>(PENDING_KEY)) ?? [], ...duplicated])
    for (const roundId of pending) {
      try {
        if (await voidRound(roundId)) pending.delete(roundId)
      } catch (err) {
        log.error('void round failed', { round: roundId, error: errorText(err) })
      }
    }
    await store.setKv(PENDING_KEY, [...pending])
  }

  return {
    async tick(): Promise<void> {
      const now = clock().getTime()
      if (now < nextPoll) return
      nextPoll = now + POLL_MS
      await poll()
    },
  }
}

// Session-level lock: one writer for the duplicate detector, on its own key.
async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext('ghost-race-duplicates')) as ok",
    )
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

function poolStore(pool: Pool): DuplicateStore {
  return {
    getKv: (key) => getKv(pool, key),
    setKv: (key, value) => setKv(pool, key, value),
    picks: (roundId) => listPicksForRound(pool, roundId),
    setRefund: async (pickId, refundTx) => {
      await pool.query('update picks set refund_tx = $2 where id = $1', [pickId, refundTx])
    },
  }
}

const duplicates: Job = {
  name: 'duplicates',
  async start(ctx) {
    const pool = ctx.pool()
    let engine: ReturnType<typeof createDuplicates> | undefined
    return runScheduler({
      log: ctx.log,
      lock: () => tryLock(pool),
      tick: () => {
        if (!engine) {
          engine = createDuplicates({
            store: poolStore(pool),
            hcs: createHcsPublisher(ctx.config),
            ghost: ghostFromContext(ctx),
            mirror: (topicId, afterSequence) =>
              fetchTopicMessages(ctx.config.MIRROR_NODE_URL, topicId, { afterSequence, fetch: ctx.fetch }),
            config: ctx.config,
            clock: ctx.clock,
            log: ctx.log,
          })
        }
        return engine.tick()
      },
    })
  },
}

export default duplicates
