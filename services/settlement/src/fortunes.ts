import { PAIR, REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import { evaluateClaim, priceOf } from '@ghost/protocol/score'
import type { FortuneId, Message } from '@ghost/protocol/types'
import type { FortunesRow } from '@ghost/store'
import { z } from 'zod'
import type { GhostClient } from './ghostclient.js'
import type { HcsPublisher } from './hcs.js'
import type { Logger } from './log.js'
import type { PaymentExpect, PaymentResult } from './payments.js'
import type { UniswapClient } from './uniswap.js'

export type FortuneStore = {
  due(now: Date): Promise<FortunesRow[]>
  getKv<T = unknown>(key: string): Promise<T | null>
  setKv(key: string, value: unknown): Promise<void>
}

export type FortuneDeps = {
  store: FortuneStore
  quote: UniswapClient['quote']
  ghost: Pick<GhostClient, 'revealFortune'>
  hcs: Pick<HcsPublisher, 'publish'>
  verify: (txId: string, expect: PaymentExpect) => Promise<PaymentResult>
  recordRevenue: (args: { amountTinybar: string; payer: string; tx: string; ref: string }) => Promise<unknown>
  config: { GHOST_ACCOUNT_ID: string; FORTUNE_FEE_TINYBAR: string; QUOTE_CHAIN_ID: number }
  clock: () => Date
  log: Pick<Logger, 'warn' | 'error'>
}

type Close = { voided: true } | { voided: false; price: string }
type Revealed = { plan: unknown }

const GRACE_MS = REVEAL_GRACE_SECONDS * 1000
const planSchema = z.object({ cmp: z.enum(['lt', 'gt']), threshold: z.string() })
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const step = (id: string, n: number) => `fortune-step:${id}:${n}`
const doneKey = (id: string) => `fortune-done:${id}`

export function scoreFortune(plan: { cmp: 'lt' | 'gt'; threshold: string }, closePrice: string) {
  return { hit: evaluateClaim(plan.cmp, plan.threshold, closePrice), price: closePrice }
}

export function createFortunes(deps: FortuneDeps) {
  const { store, quote, ghost, hcs, verify, recordRevenue, config, clock, log } = deps

  async function takeClose(id: FortuneId): Promise<Close> {
    let close: Close
    let message: Message
    try {
      const q = await quote({ chainId: config.QUOTE_CHAIN_ID, amountIn: PAIR.amountIn }, { priority: 'score' })
      const price = priceOf(q.amountIn, q.amountOut)
      close = { voided: false, price }
      message = {
        v: 1,
        type: 'quote',
        id,
        phase: 'close',
        chainId: q.chainId,
        tokenIn: PAIR.tokenIn,
        tokenOut: PAIR.tokenOut,
        amountIn: q.amountIn,
        amountOut: q.amountOut,
        quoteId: q.quoteId,
        requestedAt: q.requestedAt,
      }
    } catch (err) {
      log.warn('close quote failed, voiding fortune', { id, error: errorText(err) })
      close = { voided: true }
      message = { v: 1, type: 'result', id, status: 'void', reason: 'quote_unavailable' }
    }
    await hcs.publish('rounds', message)
    await store.setKv(step(id, 1), close)
    return close
  }

  async function reveal(id: FortuneId): Promise<Revealed> {
    const res = await ghost.revealFortune(id)
    const revealed: Revealed = { plan: res.plan }
    await store.setKv(step(id, 2), revealed)
    return revealed
  }

  async function process(row: FortunesRow, now: Date): Promise<void> {
    const id = row.id as FortuneId
    if (!row.deadline || row.deadline.getTime() > now.getTime()) return
    if (await store.getKv(doneKey(id))) return

    const revealedBefore = await store.getKv<Revealed>(step(id, 2))
    if (!revealedBefore && now.getTime() >= row.deadline.getTime() + GRACE_MS) {
      const close = await store.getKv<Close>(step(id, 1))
      if (close?.voided !== true) {
        await hcs.publish('rounds', { v: 1, type: 'result', id, status: 'void', reason: 'missing_reveal' })
      }
      await store.setKv(doneKey(id), true)
      return
    }

    const close = (await store.getKv<Close>(step(id, 1))) ?? (await takeClose(id))
    const revealed = revealedBefore ?? (await reveal(id))

    if (!close.voided && !(await store.getKv(step(id, 3)))) {
      const { hit, price } = scoreFortune(planSchema.parse(revealed.plan), close.price)
      await hcs.publish('rounds', { v: 1, type: 'result', id, status: 'ok', hit, price })
      await store.setKv(step(id, 3), true)
    }

    if (!(await store.getKv(step(id, 4)))) {
      const tx = row.payment_tx
      if (!tx) throw new Error(`fortune ${id} has no payment_tx`)
      const result = await verify(tx, {
        payee: config.GHOST_ACCOUNT_ID,
        amountTinybar: config.FORTUNE_FEE_TINYBAR,
        windowStart: row.created_at,
        windowEnd: row.deadline,
      })
      if (!result.ok) {
        log.warn('fortune payment not verified yet', { fortune: id, reason: result.reason })
        return
      }
      await recordRevenue({ amountTinybar: config.FORTUNE_FEE_TINYBAR, payer: result.payer, tx, ref: id })
      // shortcut: a crash between the ledger write and its marker records the revenue twice, no transaction spans HCS and the database
      await store.setKv(step(id, 4), true)
    }

    await store.setKv(doneKey(id), true)
  }

  return {
    async tick(): Promise<void> {
      const now = clock()
      for (const row of await store.due(now)) {
        try {
          await process(row, now)
        } catch (err) {
          log.error('fortune step failed', { fortune: row.id, error: errorText(err) })
        }
      }
    },
  }
}
