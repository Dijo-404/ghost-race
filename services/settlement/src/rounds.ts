import type { Pool, PoolClient } from 'pg'
import { PAIR, ROUND_SECONDS, SEAL_LEAD_SECONDS } from '@ghost/protocol/constants'
import type { RaceId, VoidReason } from '@ghost/protocol/types'
import { GhostError, type GhostClient } from './ghostclient.js'
import type { HcsPublisher } from './hcs.js'
import type { Logger } from './log.js'
import type { Quote, UniswapClient } from './uniswap.js'

export const TICK_MS = 1000
export const LOCK_RETRY_MS = 10_000

const ROUND_RE = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/
const ROUND_MS = ROUND_SECONDS * 1000

export type KvStore = {
  get: <T>(key: string) => Promise<T | null>
  set: (key: string, value: unknown) => Promise<void>
}

export type QuoteRecord = { quoteId: string; amountOut: string; requestedAt: string }

export type RoundState = {
  commit?: true
  voided?: VoidReason
  open?: QuoteRecord
  close?: QuoteRecord
  reveal?: true
}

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

  async function voidRound(id: RaceId, reason: VoidReason): Promise<void> {
    await hcs.publish('rounds', { v: 1, type: 'result', id, status: 'void', reason })
    await kv.set(`refund-needed:${id}`, 'void_round')
    await kv.set(`scored:${id}`, true)
  }

  async function advance(id: RaceId): Promise<void> {
    const times = scheduleFor(id)
    for (;;) {
      const state: RoundState = (await kv.get<RoundState>(key(id))) ?? {}
      const now = clock()

      if (!state.commit) {
        if (now < times.commitAt) return
        try {
          await ghost.commit({ game: 'race', id, opensAt: iso(times.openAt), closesAt: iso(times.closeAt) })
          await kv.set(key(id), { ...state, commit: true })
        } catch (err) {
          if (!(err instanceof GhostError && err.status === 423)) throw err
          await voidRound(id, 'ghost_paused')
          await kv.set(key(id), { commit: true, voided: 'ghost_paused' })
          return
        }
      } else if (!state.voided && !state.open) {
        if (now < times.openAt) return
        await quoteStep(id, 'open', state)
      } else if (!state.voided && !state.close) {
        if (now < times.closeAt) return
        await quoteStep(id, 'close', state)
      } else if (state.voided === 'ghost_paused' || state.reveal) {
        return
      } else {
        if (now < times.closeAt) return
        await ghost.reveal({ game: 'race', id })
        await kv.set(key(id), { ...state, reveal: true })
      }
    }
  }

  async function quoteStep(id: RaceId, phase: 'open' | 'close', state: RoundState): Promise<void> {
    let quote: Quote
    try {
      quote = await uniswap.quote({ chainId, amountIn: PAIR.amountIn }, { priority: 'score' })
    } catch (err) {
      log.warn('quote failed, voiding round', { id, phase, error: err instanceof Error ? err.message : String(err) })
      await voidRound(id, 'quote_unavailable')
      await kv.set(key(id), { ...state, voided: 'quote_unavailable' })
      return
    }
    await hcs.publish('rounds', {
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
    })
    const record = { quoteId: quote.quoteId, amountOut: quote.amountOut, requestedAt: quote.requestedAt }
    await kv.set(key(id), phase === 'open' ? { ...state, open: record } : { ...state, close: record })
  }

  return {
    async tick(): Promise<void> {
      const now = clock().getTime()
      const ids = new Set([
        roundIdAt(new Date(now - ROUND_MS)),
        roundIdAt(new Date(now)),
        roundIdAt(new Date(now + SEAL_LEAD_SECONDS * 1000)),
      ])
      for (const id of ids) {
        await advance(id).catch((err: unknown) => {
          log.warn('round step failed', { id, error: err instanceof Error ? err.message : String(err) })
        })
      }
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
      opts.log.warn('scheduler failed', { error: err instanceof Error ? err.message : String(err) })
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
