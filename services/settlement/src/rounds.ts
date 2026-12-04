import type { Pool, PoolClient } from 'pg'
import { PAIR, REVEAL_GRACE_SECONDS, ROUND_SECONDS, SEAL_LEAD_SECONDS } from '@ghost/protocol/constants'
import type { Message, RaceId, VoidReason } from '@ghost/protocol/types'
import { GhostError, type CommitResult, type GhostClient } from './ghostclient.js'
import type { HcsPublisher } from './hcs.js'
import type { Logger } from './log.js'
import type { Quote, UniswapClient } from './uniswap.js'

export const TICK_MS = 1000
export const LOCK_RETRY_MS = 10_000
// Quotes must start near their instant; a late quote would not price the round it claims.
export const QUOTE_TOLERANCE_MS = 15_000

const ROUND_RE = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/
const ROUND_MS = ROUND_SECONDS * 1000
const GRACE_MS = REVEAL_GRACE_SECONDS * 1000

export type KvStore = {
  get: <T>(key: string) => Promise<T | null>
  set: (key: string, value: unknown) => Promise<void>
}

export type QuoteRecord = { quoteId: string; amountOut: string; requestedAt: string }

// Written before its publish, so a retry re-sends this exact message and never takes a new price.
export type PendingQuote = { phase: 'open' | 'close'; record: QuoteRecord; message: Message }

export type RoundState = {
  commit?: true
  voided?: VoidReason
  open?: QuoteRecord
  close?: QuoteRecord
  pending?: PendingQuote
  reveal?: true
}

export type RefundNeeded = { reason: VoidReason }

export type RoundDeps = {
  kv: KvStore
  ghost: Pick<GhostClient, 'commit' | 'reveal'>
  uniswap: Pick<UniswapClient, 'quote'>
  hcs: HcsPublisher
  clock: () => Date
  log: Logger
  chainId: number
}

export type Lease = Pick<PoolClient, 'on' | 'release'>

const iso = (date: Date) => date.toISOString().replace(/\.\d{3}Z$/, 'Z')
const key = (id: RaceId) => `round:${id}`
const refundKey = (id: RaceId) => `refund-needed:${id}`
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
// consensusTimestamp is "seconds.nanos"; openAt is whole-second, so comparing whole seconds is exact. Malformed input is not before openAt.
const beforeOpen = (consensus: string, openAt: Date) =>
  /^\d+(\.\d+)?$/.test(consensus) && Number(consensus.split('.')[0]) < openAt.getTime() / 1000

export function roundIdAt(date: Date): RaceId {
  const boundary = new Date(Math.floor(date.getTime() / ROUND_MS) * ROUND_MS)
  return `r-${iso(boundary).slice(0, 16)}Z`
}

export function scheduleFor(id: RaceId) {
  const match = ROUND_RE.exec(id)
  if (!match) throw new Error(`invalid round id ${id}`)
  const openAt = new Date(`${match[1]}:00Z`)
  if (Number.isNaN(openAt.getTime()) || roundIdAt(openAt) !== id) throw new Error(`round id ${id} is not aligned`)
  const ms = openAt.getTime()
  return {
    commitAt: new Date(ms - SEAL_LEAD_SECONDS * 1000),
    openAt,
    closeAt: new Date(ms + ROUND_MS),
    entryClosesAt: new Date(ms + 60_000),
  }
}

// Session-level lock: held on a dedicated connection for the life of the process.
export async function tryLock(pool: Pool): Promise<Lease | null> {
  const client = await pool.connect()
  try {
    const { rows } = await client.query<{ ok: boolean }>(
      "select pg_try_advisory_lock(hashtext('ghost-race-scheduler')) as ok",
    )
    if (rows[0]?.ok) return client
  } catch (err) {
    client.release(true)
    throw err
  }
  client.release()
  return null
}

export function createRounds(deps: RoundDeps) {
  const { kv, ghost, uniswap, hcs, clock, log, chainId } = deps
  const revealing = new Set<RaceId>()
  // One advance per round at a time; a slow step (commit, quote) must not hold the tick for other rounds.
  const busy = new Map<RaceId, Promise<void>>()

  async function patch(id: RaceId, fields: RoundState): Promise<void> {
    const current = (await kv.get<RoundState>(key(id))) ?? {}
    await kv.set(key(id), { ...current, ...fields })
  }

  // The refund flag is written first: it alone stops every later quote and commit, so a failed round write cannot reopen the round.
  async function voidRound(id: RaceId, reason: VoidReason): Promise<void> {
    await kv.set(refundKey(id), { reason } satisfies RefundNeeded)
    await patch(id, { voided: reason })
  }

  // Detached so a slow reveal (swap plus retries) never delays commits or quotes.
  function startReveal(id: RaceId): void {
    if (revealing.has(id)) return
    revealing.add(id)
    void ghost
      .reveal({ game: 'race', id })
      .then(() => patch(id, { reveal: true }))
      .catch((err: unknown) => {
        log.warn('reveal failed, retrying', { id, error: errorText(err) })
      })
      .finally(() => revealing.delete(id))
  }

  async function advance(id: RaceId): Promise<void> {
    const times = scheduleFor(id)
    for (;;) {
      const state: RoundState = (await kv.get<RoundState>(key(id))) ?? {}
      const needed = await kv.get<RefundNeeded>(refundKey(id))
      const voided = needed?.reason ?? state.voided
      const now = clock().getTime()

      if (!voided && !state.commit) {
        if (now < times.commitAt.getTime()) return
        let receipt: CommitResult
        try {
          receipt = await ghost.commit({ game: 'race', id, opensAt: iso(times.openAt), closesAt: iso(times.closeAt) })
        } catch (err) {
          // After openAt a failed commit may still have landed with picks, so void it for the results job to refund.
          const refused = err instanceof GhostError && (err.status === 423 || err.code === 'TOO_LATE')
          if (refused || now >= times.openAt.getTime()) {
            await voidRound(id, 'ghost_paused')
            continue
          }
          throw err
        }
        // A retry can get back a commit the ghost published after openAt; rule 2 of the verify path rejects it.
        if (!beforeOpen(receipt.consensusTimestamp, times.openAt)) {
          await voidRound(id, 'ghost_paused')
          continue
        }
        await patch(id, { commit: true })
        continue
      }

      if (!voided && !state.open) {
        if (now < times.openAt.getTime()) return
        if (state.pending?.phase !== 'open' && now > times.openAt.getTime() + QUOTE_TOLERANCE_MS) {
          await voidRound(id, 'quote_unavailable')
          continue
        }
        await quoteStep(id, 'open', state)
        continue
      }

      if (!voided && !state.close) {
        if (now < times.closeAt.getTime()) return
        if (state.pending?.phase !== 'close' && now > times.closeAt.getTime() + QUOTE_TOLERANCE_MS) {
          await voidRound(id, 'quote_unavailable')
          continue
        }
        await quoteStep(id, 'close', state)
        continue
      }

      if (state.commit && !state.reveal && now >= times.closeAt.getTime()) startReveal(id)
      return
    }
  }

  async function quoteStep(id: RaceId, phase: 'open' | 'close', state: RoundState): Promise<void> {
    let pending = state.pending?.phase === phase ? state.pending : undefined
    if (!pending) {
      let quote: Quote
      try {
        quote = await uniswap.quote({ chainId, amountIn: PAIR.amountIn }, { priority: 'score' })
      } catch (err) {
        log.warn('quote failed, voiding round', { id, phase, error: errorText(err) })
        await voidRound(id, 'quote_unavailable')
        return
      }
      const record = { quoteId: quote.quoteId, amountOut: quote.amountOut, requestedAt: quote.requestedAt }
      pending = {
        phase,
        record,
        message: {
          v: 1,
          type: 'quote',
          id,
          phase,
          chainId: quote.chainId,
          tokenIn: PAIR.tokenIn,
          tokenOut: PAIR.tokenOut,
          amountIn: quote.amountIn,
          amountOut: quote.amountOut,
          quoteId: quote.quoteId,
          requestedAt: quote.requestedAt,
        },
      }
      await patch(id, { pending })
    }
    // shortcut: a failed write after this publish makes the next tick re-send the identical quote, no transaction spans HCS and kv
    await hcs.publish('rounds', pending.message)
    await patch(id, phase === 'open' ? { open: pending.record, pending: undefined } : { close: pending.record, pending: undefined })
  }

  return {
    tick(): Promise<void> {
      const now = clock().getTime()
      const ids = new Set<RaceId>()
      // A round stays in scope until its reveal grace ends, so a failing reveal is retried until the results job voids it.
      for (let at = Math.floor((now - ROUND_MS - GRACE_MS) / ROUND_MS) * ROUND_MS; at <= now + SEAL_LEAD_SECONDS * 1000; at += ROUND_MS) {
        if (at + ROUND_MS + GRACE_MS > now) ids.add(roundIdAt(new Date(at)))
      }
      for (const id of ids) {
        if (busy.has(id)) continue
        busy.set(
          id,
          advance(id)
            .catch((err: unknown) => {
              log.warn('round step failed', { id, error: errorText(err) })
            })
            .finally(() => busy.delete(id)),
        )
      }
      return Promise.resolve()
    },
    // Resolves once no round advance is in flight; tests use it to observe the state a tick started.
    async idle(): Promise<void> {
      while (busy.size > 0) await Promise.allSettled([...busy.values()])
    },
  }
}

export function runScheduler(opts: {
  log: Logger
  lock: () => Promise<Lease | null>
  tick: () => Promise<void>
}): () => Promise<void> {
  let stopped = false
  let lease: Lease | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  async function run(): Promise<void> {
    let wait = TICK_MS
    try {
      if (!lease) {
        const got = await opts.lock()
        if (got) {
          lease = got
          got.on('error', (err: Error) => {
            opts.log.error('scheduler lock connection lost', { error: err.message })
            if (lease === got) lease = undefined
          })
        } else {
          wait = LOCK_RETRY_MS
        }
      }
      if (lease) await opts.tick()
    } catch (err) {
      opts.log.warn('scheduler failed', { error: errorText(err) })
      if (!lease) wait = LOCK_RETRY_MS
    }
    if (!stopped) timer = setTimeout(() => void run(), wait)
  }

  void run()

  return async () => {
    stopped = true
    clearTimeout(timer)
    lease?.release(true)
  }
}
