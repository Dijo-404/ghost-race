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

const planSchema = z.object({
  cmp: z.enum(['lt', 'gt']),
  threshold: z.string().regex(/^\d+(\.\d+)?$/),
})
type Plan = z.infer<typeof planSchema>
type Close = { voided: true } | { voided: false; price: string }
type Revealed = { plan: Plan | null }
// The indexer drops a fortune from the due list once its result lands, so payment checks wait in this queue.
type Pay = { id: string; tx: string; windowStart: string; windowEnd: string }

const GRACE_MS = REVEAL_GRACE_SECONDS * 1000
const PENDING = 'fortune-pending'
const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err))
const step = (id: string, n: number) => `fortune-step:${id}:${n}`
const doneKey = (id: string) => `fortune-done:${id}`

export function scoreFortune(plan: { cmp: 'lt' | 'gt'; threshold: string }, closePrice: string) {
  return { hit: evaluateClaim(plan.cmp, plan.threshold, closePrice), price: closePrice }
}

function resultFor(id: FortuneId, plan: Plan | null, price: string): Message {
  // shortcut: the contract has no reason for a rejected plan, so it reuses missing_reveal, add invalid_plan with a contract change
  if (!plan) return { v: 1, type: 'result', id, status: 'void', reason: 'missing_reveal' }
  return { v: 1, type: 'result', id, status: 'ok', ...scoreFortune(plan, price) }
}

export function createFortunes(deps: FortuneDeps) {
  const { store, quote, ghost, hcs, verify, recordRevenue, config, clock, log } = deps

  async function takeClose(id: FortuneId): Promise<Close> {
    let close: Close
    let message: Message | null = null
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
    }
    if (message) await hcs.publish('rounds', message)
    await store.setKv(step(id, 1), close)
    return close
  }

  async function reveal(id: FortuneId): Promise<Revealed> {
    const res = await ghost.revealFortune(id)
    const parsed = planSchema.safeParse(res.plan)
    if (!parsed.success) log.warn('fortune plan rejected', { id, error: parsed.error.message })
    const revealed: Revealed = { plan: parsed.success ? parsed.data : null }
    await store.setKv(step(id, 2), revealed)
    return revealed
  }

  async function queue(pay: Pay): Promise<void> {
    const list = (await store.getKv<Pay[]>(PENDING)) ?? []
    if (list.some((p) => p.id === pay.id)) return
    await store.setKv(PENDING, [...list, pay])
  }

  async function settle(pay: Pay): Promise<void> {
    if (!(await store.getKv(step(pay.id, 4)))) {
      const result = await verify(pay.tx, {
        payee: config.GHOST_ACCOUNT_ID,
        amountTinybar: config.FORTUNE_FEE_TINYBAR,
        windowStart: new Date(pay.windowStart),
        windowEnd: new Date(pay.windowEnd),
      })
      if (!result.ok) {
        log.warn('fortune payment not verified yet', { fortune: pay.id, reason: result.reason })
        return
      }
      await recordRevenue({ amountTinybar: config.FORTUNE_FEE_TINYBAR, payer: result.payer, tx: pay.tx, ref: pay.id })
      // shortcut: a crash between the ledger write and its marker records the revenue twice, no transaction spans HCS and the database
      await store.setKv(step(pay.id, 4), true)
    }
    await store.setKv(doneKey(pay.id), true)
    const list = (await store.getKv<Pay[]>(PENDING)) ?? []
    await store.setKv(PENDING, list.filter((p) => p.id !== pay.id))
  }

  async function process(row: FortunesRow, now: Date): Promise<void> {
    const id = row.id as FortuneId
    if (!row.deadline || row.deadline.getTime() > now.getTime()) return
    if (await store.getKv(doneKey(id))) return

    const revealedBefore = await store.getKv<Revealed>(step(id, 2))
    if (!revealedBefore && now.getTime() >= row.deadline.getTime() + GRACE_MS) {
      await hcs.publish('rounds', { v: 1, type: 'result', id, status: 'void', reason: 'missing_reveal' })
      await store.setKv(doneKey(id), true)
      return
    }

    const close = (await store.getKv<Close>(step(id, 1))) ?? (await takeClose(id))
    const revealed = revealedBefore ?? (await reveal(id))

    // Queue before the result lands: the indexer drops the row once a result lands, so later polls cannot retry this step.
    if (!(await store.getKv(step(id, 4)))) {
      const tx = row.payment_tx
      if (!tx) throw new Error(`fortune ${id} has no payment_tx`)
      await queue({ id, tx, windowStart: row.created_at.toISOString(), windowEnd: row.deadline.toISOString() })
    }

    // The void waits for the reveal, so a failed reveal keeps the fortune due for the next poll.
    if (!(await store.getKv(step(id, 3)))) {
      const result: Message = close.voided
        ? { v: 1, type: 'result', id, status: 'void', reason: 'quote_unavailable' }
        : resultFor(id, revealed.plan, close.price)
      await hcs.publish('rounds', result)
      await store.setKv(step(id, 3), true)
    }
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
      for (const pay of (await store.getKv<Pay[]>(PENDING)) ?? []) {
        try {
          await settle(pay)
        } catch (err) {
          log.error('fortune revenue failed', { fortune: pay.id, error: errorText(err) })
        }
      }
    },
  }
}
