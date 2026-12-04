import type { Pool } from 'pg'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import { decodeMirrorMessage, encodeMessage } from '@ghost/protocol/messages'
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
// Past the reveal grace, a publish claim with no pick message is abandoned: results.ts then marks the pick late.
export const PUBLISH_LIMIT_MS = 10 * 60_000
// A pick sent this recently may not be visible on the Mirror yet, so it is not sent again.
const PUBLISH_LAG_MS = 60_000

export type PaymentWindow = {
  payee: string
  amountTinybar: string
  windowStart: Date
  windowEnd: Date
}

export type VerifyResult = { ok: true; inWindow: boolean } | { ok: false; reason: string }

export type Hcs = { hcsSeq: string; hcsTs: string | null }
type LedgerState = { status: 'pending' } | { status: 'done'; ledgerSeq: string }
// The first decision for a pick, written before anything is published. results.ts reads it, so a pick is published or late, never both.
export type Claim = 'publish' | 'late'
type ClaimResult = { inserted: boolean; value: Claim }

export interface PickStore {
  pending(): Promise<PicksRow[]>
  awaitingLedger(): Promise<PicksRow[]>
  round(id: string): Promise<RoundsRow | null>
  setHcs(id: string, value: Hcs & { ledgerSeq: string | null }): Promise<void>
  setOutcome(id: string, outcome: string, refundTx: string | null): Promise<void>
  getKv<T = unknown>(key: string): Promise<T | null>
  setKv(key: string, value: unknown): Promise<void>
  claim(key: string, value: Claim): Promise<ClaimResult>
}

export type PickDeps = {
  store: PickStore
  hcs: Pick<HcsPublisher, 'publish'>
  ghost: Pick<GhostClient, 'refund'>
  verify: (paymentTx: string, window: PaymentWindow) => Promise<VerifyResult>
  recordRevenue: (pick: PicksRow) => Promise<HcsReceipt>
  // The pick message already on the rounds topic for this payment, if a publish got that far before a crash.
  findSent: (round: RoundsRow, paymentTx: string) => Promise<Hcs | null>
  config: Pick<Config, 'GHOST_ACCOUNT_ID' | 'ENTRY_FEE_TINYBAR' | 'ENTRY_WINDOW_SECONDS'>
  clock: () => Date
  log: Logger
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const claimKey = (pickId: string) => `pick-claim:${pickId}`
const sentKey = (pickId: string) => `pick-sent:${pickId}`
const attemptKey = (pickId: string) => `pick-attempt:${pickId}`

// The protocol refuses some pick messages (a free pick's paymentTx), so they must never be claimed for publish.
function sendError(message: PickMessage): string | null {
  try {
    encodeMessage(message)
    return null
  } catch (err) {
    return errorText(err)
  }
}

export async function claimKv(pool: Pool, key: string, value: Claim): Promise<ClaimResult> {
  const { rowCount } = await pool.query(
    'insert into kv (key, value) values ($1, $2) on conflict (key) do nothing',
    [key, JSON.stringify(value)],
  )
  const { rows } = await pool.query<{ value: Claim }>('select value from kv where key = $1', [key])
  return { inserted: rowCount === 1, value: rows[0]!.value }
}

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
  const { store, hcs, ghost, verify, recordRevenue, findSent, config, clock, log } = deps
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
    if (row.payment_tx.startsWith('free-')) {
      await store.setOutcome(row.id, 'late', null)
      return
    }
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

  // Returns what to do with a pick that has no claim yet; 'wait' and 'rejected' end this tick.
  async function vet(row: PicksRow, round: RoundsRow, graceEnd: number): Promise<'ready' | 'wait' | 'rejected' | 'late'> {
    const now = clock().getTime()
    const windowEnd = round.opens_at.getTime() + windowMs
    const pastDeadline = now >= graceEnd
    if (row.payment_tx.startsWith('free-')) {
      const at = row.created_at.getTime()
      if (at < round.opens_at.getTime() || at >= windowEnd || pastDeadline) {
        log.warn('free pick outside entry window', { pick: row.id })
        return 'late'
      }
      return 'ready'
    }
    const window: PaymentWindow = {
      payee: config.GHOST_ACCOUNT_ID,
      amountTinybar: config.ENTRY_FEE_TINYBAR,
      windowStart: round.opens_at,
      windowEnd: new Date(windowEnd),
    }
    let result: VerifyResult
    try {
      result = await verify(row.payment_tx, window)
    } catch (err) {
      // Before the deadline a throw is retried on the next tick; after it, the pick can only end here.
      if (!pastDeadline) throw err
      await reject(row, 'verify_error')
      return 'rejected'
    }
    if (result.ok && (!result.inWindow || pastDeadline)) return 'late'
    if (!result.ok) {
      if (!pastDeadline && clock().getTime() < windowEnd + REJECT_GRACE_MS) return 'wait'
      await reject(row, result.reason)
      return 'rejected'
    }
    return 'ready'
  }

  async function handle(row: PicksRow): Promise<void> {
    if (row.outcome || (await store.getKv(`pick-rejected:${row.id}`))) return
    const free = row.payment_tx.startsWith('free-')
    let sent = await store.getKv<Hcs>(sentKey(row.id))

    if (!sent) {
      const round = await store.round(row.round_id)
      if (!round) throw new Error(`round ${row.round_id} not found`)
      const graceEnd = round.closes_at.getTime() + graceMs
      const message: PickMessage = {
        v: 1,
        type: 'pick',
        id: row.round_id as RaceId,
        player: row.player_account,
        choice: row.choice,
        paymentTx: row.payment_tx,
      }

      let want = await store.getKv<Claim>(claimKey(row.id))
      if (want === null) {
        const verdict = await vet(row, round, graceEnd)
        if (verdict === 'wait' || verdict === 'rejected') return
        const unsendable = sendError(message)
        if (unsendable) log.error('pick message cannot be sent, pick claimed late', { pick: row.id, error: unsendable })
        // Read the clock again: verification can run past the deadline after vet checked it.
        want = verdict === 'late' || unsendable !== null || clock().getTime() >= graceEnd ? 'late' : 'publish'
      }
      const claim = await store.claim(claimKey(row.id), want)
      if (claim.value === 'late') {
        await refundLate(row)
        return
      }
      if (clock().getTime() >= graceEnd + PUBLISH_LIMIT_MS) return
      // A publish claim that was already there means a crash may have sent the message: look for it, and wait out the Mirror lag before sending again.
      if (!claim.inserted) {
        sent = await findSent(round, row.payment_tx)
        const attempt = await store.getKv<number>(attemptKey(row.id))
        if (!sent && attempt !== null && clock().getTime() < attempt + PUBLISH_LAG_MS) return
      }
      if (!sent) {
        await store.setKv(attemptKey(row.id), clock().getTime())
        const receipt = await hcs.publish('rounds', message)
        sent = { hcsSeq: String(receipt.sequence), hcsTs: receipt.consensusTimestamp }
      }
      const published = sent
      await retried(() => store.setKv(sentKey(row.id), published))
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
    claim: (key, value) => claimKv(pool, key, value),
  }
}

type MirrorRecord = { sequence_number?: unknown; consensus_timestamp?: unknown; message?: unknown }

function pickBody(message: unknown): { type?: unknown; id?: unknown; paymentTx?: unknown } | null {
  if (typeof message !== 'string') return null
  try {
    return JSON.parse(new TextDecoder().decode(decodeMirrorMessage(message)))
  } catch {
    return null
  }
}

// Scans the rounds topic from the round's open. The commit sequence belongs to the commits topic, so it cannot bound this scan.
export async function findRoundsSent(
  ctx: { config: Pick<Config, 'MIRROR_NODE_URL' | 'TOPIC_ROUNDS'>; fetch: typeof fetch },
  round: Pick<RoundsRow, 'id' | 'opens_at'>,
  paymentTx: string,
): Promise<Hcs | null> {
  const base = ctx.config.MIRROR_NODE_URL.replace(/\/+$/, '')
  const path = `/api/v1/topics/${ctx.config.TOPIC_ROUNDS}/messages`
  const since = Math.floor(round.opens_at.getTime() / 1000)
  let url: string | null = `${base}${path}?order=asc&limit=100&timestamp=gte:${since}.000000000`
  const seen = new Set<string>()
  while (url !== null) {
    if (seen.has(url)) throw new Error('mirror links.next repeats a page')
    seen.add(url)
    const res = await ctx.fetch(url)
    if (!res.ok) throw new Error(`mirror returned ${res.status} for the rounds topic`)
    const page = (await res.json()) as { messages?: MirrorRecord[]; links?: { next?: unknown } | null }
    for (const m of page.messages ?? []) {
      const body = pickBody(m.message)
      if (body?.type !== 'pick' || body.id !== round.id || body.paymentTx !== paymentTx) continue
      if (typeof m.sequence_number !== 'number' || typeof m.consensus_timestamp !== 'string') continue
      return { hcsSeq: String(m.sequence_number), hcsTs: m.consensus_timestamp }
    }
    const next = page.links?.next
    if (typeof next !== 'string') break
    const link = new URL(next, base + '/')
    if (link.origin !== new URL(base).origin || !link.pathname.startsWith(path)) {
      throw new Error('mirror links.next leaves the rounds topic')
    }
    url = link.toString()
  }
  return null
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
            findSent: (round, paymentTx) => findRoundsSent(ctx, round, paymentTx),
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
