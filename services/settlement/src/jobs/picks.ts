import type { Pool } from 'pg'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import type { PickMessage, RaceId } from '@ghost/protocol/types'
import type { PicksRow, RoundsRow } from '@ghost/store'
import { getKv, setKv } from '@ghost/store/kv'
import { listPendingPicks, setPickHcsSeq, setPickOutcome } from '@ghost/store/picks'
import { getRound } from '@ghost/store/rounds'
import type { Config } from '../config.js'
import type { Job } from '../ctx.js'
import { recordEntryRevenue } from '../ledger.js'
import { ghostFromContext, type GhostClient } from '../ghostclient.js'
import { createHcsPublisher, type HcsPublisher, type HcsReceipt } from '../hcs.js'
import type { Logger } from '../log.js'
import { verifyPayment } from '../payments.js'
import { runScheduler, type Lease } from '../rounds.js'

const REJECT_GRACE_MS = 60_000

export type PaymentWindow = {
  payee: string
  amountTinybar: string
  windowStart: Date
  windowEnd: Date
}

export type VerifyResult = { ok: true; inWindow: boolean } | { ok: false; reason: string }

export type Hcs = { hcsSeq: string; hcsTs: string | null }
type LedgerState = { status: 'pending' } | { status: 'done'; ledgerSeq: string }

export interface PickStore {
  pending(): Promise<PicksRow[]>
  awaitingLedger(): Promise<PicksRow[]>
  round(id: string): Promise<RoundsRow | null>
  setHcs(id: string, value: Hcs & { ledgerSeq: string | null }): Promise<void>
  setOutcome(id: string, outcome: string, refundTx: string | null): Promise<void>
  getKv<T = unknown>(key: string): Promise<T | null>
  setKv(key: string, value: unknown): Promise<void>
}

export type PickDeps = {
  store: PickStore
  hcs: Pick<HcsPublisher, 'publish'>
  ghost: Pick<GhostClient, 'refund'>
  verify: (paymentTx: string, window: PaymentWindow) => Promise<VerifyResult>
  recordRevenue: (pick: PicksRow) => Promise<HcsReceipt>
  config: Pick<Config, 'GHOST_ACCOUNT_ID' | 'ENTRY_FEE_TINYBAR' | 'ENTRY_WINDOW_SECONDS'>
  clock: () => Date
  log: Logger
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))

// shortcut: no backoff between tries; if all fail, the next tick can republish the pick (readers dedupe on paymentTx), add backoff when this shows up
async function retried(step: () => Promise<void>, tries = 5): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await step()
    } catch (err) {
      if (attempt >= tries) throw err
    }
  }
}

export function createPicks(deps: PickDeps) {
  const { store, hcs, ghost, verify, recordRevenue, config, clock, log } = deps
  const windowMs = config.ENTRY_WINDOW_SECONDS * 1000
  const graceMs = REVEAL_GRACE_SECONDS * 1000

  async function ledger(row: PicksRow, sent: Hcs): Promise<void> {
    const key = `pick-ledger:${row.id}`
    const state = await store.getKv<LedgerState>(key)
    if (state?.status === 'done') {
      await store.setHcs(row.id, { ...sent, ledgerSeq: state.ledgerSeq })
      return
    }
    await store.setKv(key, { status: 'pending' })
    const receipt = await recordRevenue(row)
    const ledgerSeq = String(receipt.sequence)
    // shortcut: if every try of this 'done' write fails, the next tick records the revenue again; check the ledger topic first if that happens
    await retried(() => store.setKv(key, { status: 'done', ledgerSeq }))
    await store.setHcs(row.id, { ...sent, ledgerSeq })
  }

  async function reject(row: PicksRow, reason: string): Promise<void> {
    await store.setKv(`pick-rejected:${row.id}`, { reason })
    log.warn('pick rejected', { pick: row.id, reason })
  }

  async function refundLate(row: PicksRow): Promise<void> {
    const refundKey = `pick-refund:${row.id}`
    let refundTx = await store.getKv<string>(refundKey)
    if (!refundTx) {
      refundTx = (
        await ghost.refund({
          roundId: row.round_id,
          account: row.player_account,
          amountTinybar: config.ENTRY_FEE_TINYBAR,
          reason: 'late_entry',
        })
      ).tx
      await store.setKv(refundKey, refundTx)
    }
    await store.setOutcome(row.id, 'late', refundTx)
  }

  async function handle(row: PicksRow): Promise<void> {
    if (row.outcome || (await store.getKv(`pick-rejected:${row.id}`))) return
    const free = row.payment_tx.startsWith('free-')
    let sent = await store.getKv<Hcs>(`pick-sent:${row.id}`)

    if (!sent) {
      const round = await store.round(row.round_id)
      if (!round) throw new Error(`round ${row.round_id} not found`)
      const windowEnd = new Date(round.opens_at.getTime() + windowMs)
      // Same limit results.ts uses: after it, an unposted pick is dropped, so nothing may be published.
      const pastDeadline = clock().getTime() >= round.closes_at.getTime() + graceMs

      if (free) {
        const at = row.created_at.getTime()
        if (at < round.opens_at.getTime() || at >= windowEnd.getTime() || pastDeadline) {
          log.warn('free pick outside entry window', { pick: row.id })
          await store.setOutcome(row.id, 'late', null)
          return
        }
      } else {
        const window: PaymentWindow = {
          payee: config.GHOST_ACCOUNT_ID,
          amountTinybar: config.ENTRY_FEE_TINYBAR,
          windowStart: round.opens_at,
          windowEnd,
        }
        let result: VerifyResult
        try {
          result = await verify(row.payment_tx, window)
        } catch (err) {
          // Before the deadline a throw is retried on the next tick; after it, the pick can only end here.
          if (!pastDeadline) throw err
          await reject(row, 'verify_error')
          return
        }
        if (result.ok && (!result.inWindow || pastDeadline)) {
          await refundLate(row)
          return
        }
        if (!result.ok) {
          if (!pastDeadline && clock().getTime() < windowEnd.getTime() + REJECT_GRACE_MS) return
          await reject(row, result.reason)
          return
        }
      }

      const message: PickMessage = {
        v: 1,
        type: 'pick',
        id: row.round_id as RaceId,
        player: row.player_account,
        choice: row.choice,
        paymentTx: row.payment_tx,
      }
      const receipt = await hcs.publish('rounds', message)
      const published: Hcs = { hcsSeq: String(receipt.sequence), hcsTs: receipt.consensusTimestamp }
      await retried(() => store.setKv(`pick-sent:${row.id}`, published))
      sent = published
    }

    await store.setHcs(row.id, { ...sent, ledgerSeq: null })
    if (!free) await ledger(row, sent)
  }

  async function guard(row: PicksRow, step: () => Promise<void>): Promise<void> {
    try {
      await step()
    } catch (err) {
      log.error('pick step failed', { pick: row.id, error: errorText(err) })
    }
  }

  return {
    async tick(): Promise<void> {
      for (const row of await store.awaitingLedger()) {
        const seq = row.hcs_seq
        if (seq) await guard(row, () => ledger(row, { hcsSeq: seq, hcsTs: row.hcs_ts }))
      }
      for (const row of await store.pending()) {
        await guard(row, () => handle(row))
      }
    },
  }
}

// Session-level lock: the same single-poller guarantee as the scheduler, on its own key.
async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext('ghost-race-picks')) as ok",
    )
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

function poolStore(pool: Pool): PickStore {
  return {
    pending: () => listPendingPicks(pool),
    awaitingLedger: async () =>
      (
        await pool.query<PicksRow>(
          "select * from picks where hcs_seq is not null and ledger_seq is null and payment_tx not like 'free-%' order by id",
        )
      ).rows,
    round: (id) => getRound(pool, id),
    // shortcut: store picks.ts still takes (hcsSeq, ledgerSeq, hcsTs); switch to the issue order when #8 lands
    setHcs: (id, v) => setPickHcsSeq(pool, id, v.hcsSeq, v.ledgerSeq, v.hcsTs),
    setOutcome: (id, outcome, refundTx) => setPickOutcome(pool, id, outcome, refundTx),
    getKv: (key) => getKv(pool, key),
    setKv: (key, value) => setKv(pool, key, value),
  }
}

const picks: Job = {
  name: 'picks',
  async start(ctx) {
    const pool = ctx.pool()
    let engine: ReturnType<typeof createPicks> | undefined
    return runScheduler({
      log: ctx.log,
      lock: () => tryLock(pool),
      tick: () => {
        if (!engine) {
          const hcs = createHcsPublisher(ctx.config)
          engine = createPicks({
            store: poolStore(pool),
            hcs,
            ghost: ghostFromContext(ctx),
            verify: (paymentTx, window) =>
              verifyPayment(paymentTx, window, { fetch: ctx.fetch, mirrorUrl: ctx.config.MIRROR_NODE_URL }),
            recordRevenue: (row) =>
              recordEntryRevenue(hcs, {
                amountTinybar: ctx.config.ENTRY_FEE_TINYBAR,
                payer: row.player_account,
                tx: row.payment_tx,
                ref: row.round_id,
              }),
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

export default picks
