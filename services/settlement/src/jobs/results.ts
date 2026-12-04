import type { Pool } from 'pg'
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
const quoteSchema = z.object({ price: z.string() })
const planSchema = z.object({ dir: z.enum(['UP', 'DOWN', 'FLAT']), pUp: z.number().min(0).max(1) })

// Stored before anything is published, so a retry sends the same messages.
interface Decision {
  result: ResultMessage
  resultSent: boolean
  settles: Array<{ pick: string; settle: Settle }>
}

export interface ResultStore {
  closedUnscored(now: Date): Promise<RoundsRow[]>
  picks(roundId: string): Promise<PicksRow[]>
  refundOwed(): Promise<PicksRow[]>
  setOutcome(id: string, outcome: string, refundTx: string | null): Promise<void>
  getKv<T = unknown>(key: string): Promise<T | null>
  setKv(key: string, value: unknown): Promise<void>
}

export interface ResultDeps {
  store: ResultStore
  hcs: { publish(topic: 'rounds', message: Message): Promise<unknown> }
  ghost: Pick<GhostClient, 'refund'>
  entryFeeTinybar: string
  clock: () => Date
  log: Pick<Logger, 'warn' | 'error'>
}

const scoredKey = (roundId: string) => `scored:${roundId}`
const decidedKey = (roundId: string) => `decided:${roundId}`

export async function scorePoll(deps: ResultDeps): Promise<void> {
  const now = deps.clock()
  for (const round of await deps.store.closedUnscored(now)) {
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

async function scoreRound(deps: ResultDeps, round: RoundsRow, now: Date): Promise<void> {
  const id = round.id as RaceId
  const picks = (await deps.store.picks(id)).filter((pick) => pick.outcome !== 'late')
  // A pick without its pick message may still turn out late, so the round waits for it.
  if (picks.some((pick) => pick.hcs_seq === null)) return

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
    // Refund settles wait for phase B, which publishes them with the refund tx.
    if (!REFUND_OUTCOMES.includes(settle.outcome)) await deps.hcs.publish('rounds', settleMessage(settle))
    // shortcut: a crash between a settle publish and its outcome write repeats that one settle, no transaction spans HCS and the database
    await deps.store.setOutcome(pick, settle.outcome, null)
  }
  await deps.store.setKv(scoredKey(id), true)
}

async function decide(
  deps: ResultDeps,
  round: RoundsRow,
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

  if (round.reveal_seq !== null) {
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

  if (now.getTime() >= round.closes_at.getTime() + REVEAL_GRACE_SECONDS * 1000) {
    return buildVoidResult({ id, reason: 'missing_reveal', picks: inputs })
  }
  return null
}

async function refundPick(deps: ResultDeps, pick: PicksRow): Promise<void> {
  if (pick.outcome !== 'player_beats_ghost' && pick.outcome !== 'void') return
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
    async refundOwed() {
      const { rows } = await pool.query<PicksRow>(
        `select * from picks where refund_tx is null and outcome in ($1, $2) order by id`,
        REFUND_OUTCOMES,
      )
      return rows
    },
    picks: (roundId) => listPicksForRound(pool, roundId),
    setOutcome: (id, outcome, refundTx) => setPickOutcome(pool, id, outcome, refundTx),
    getKv: <T = unknown>(key: string) => getKv<T>(pool, key),
    setKv: (key, value) => setKv(pool, key, value),
  }
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

const results: Job = {
  name: 'results',
  async start(ctx) {
    let hcs: HcsPublisher | undefined
    let ghost: GhostClient | undefined
    let timer: ReturnType<typeof setTimeout> | undefined
    let stopped = false

    const tick = async (): Promise<void> => {
      try {
        hcs ??= createHcsPublisher(ctx.config)
        ghost ??= ghostFromContext(ctx)
        await scorePoll({
          store: sqlStore(ctx.pool()),
          hcs,
          ghost,
          entryFeeTinybar: ctx.config.ENTRY_FEE_TINYBAR,
          clock: ctx.clock,
          log: ctx.log,
        })
      } catch (err) {
        ctx.log.error('results poll failed', { error: errorText(err) })
      }
      if (!stopped) timer = setTimeout(() => void tick(), POLL_SECONDS * 1000)
    }

    void tick()

    return async () => {
      stopped = true
      clearTimeout(timer)
    }
  },
}

export default results
