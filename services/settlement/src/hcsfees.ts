import { fetchTopicMessages, MirrorError, type MirrorMessage } from '@ghost/protocol/mirror'
import type { LedgerMessage } from '@ghost/protocol/types'
import { getKv, setKv } from '@ghost/store/kv'
import { HcsReceiptError, HcsRecordError } from './hcs.js'
import type { Context } from './ctx.js'

export type FeeEntry = {
  kind: 'cost'
  source: 'hcs'
  amount: string
  unit: 'tinybar'
  payee: string | null
  tx: string
  ref: string | null
}

export interface FeeKv {
  get<T = unknown>(key: string): Promise<T | null>
  set(key: string, value: unknown): Promise<void>
}

export type HcsFeeDeps = {
  record: (entry: FeeEntry) => Promise<{ sequence: number }>
  kv?: FeeKv
}

type FeeState = { status: 'pending' } | { status: 'landed' } | { status: 'sent'; sequence: number }
type TxFee = { txId: string; amount: string; payee: string | null }

const CURSOR = 'hcsfees:cursor'
const txKey = (txId: string) => `hcsfees:${txId}`
const MIRROR_TX_ID = /^(0\.0\.\d+)-(\d+)-(\d{9})$/
const CONSENSUS_TS = /^\d+\.\d{9}$/
const DIGITS = /^\d+$/

const poolKv = (ctx: Context): FeeKv => ({
  get: <T>(key: string) => getKv<T>(ctx.pool(), key),
  set: (key, value) => setKv(ctx.pool(), key, value),
})

export function feeMessage(e: FeeEntry): LedgerMessage {
  return {
    v: 1,
    type: 'ledger',
    kind: e.kind,
    source: e.source,
    amount: e.amount,
    unit: e.unit,
    ...(e.payee !== null && { payee: e.payee }),
    tx: e.tx,
    ...(e.ref !== null && { ref: e.ref }),
  }
}

function feeOf(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  if (typeof value === 'string' && DIGITS.test(value)) return value
  throw new MirrorError('bad_response', 'charged_tx_fee is not a tinybar amount')
}

async function txOf(ctx: Context, msg: MirrorMessage): Promise<TxFee> {
  if (!CONSENSUS_TS.test(msg.consensusTimestamp)) {
    throw new MirrorError('bad_response', 'consensus timestamp is not sec.nanos')
  }
  const base = ctx.config.MIRROR_NODE_URL.replace(/\/+$/, '')
  const res = await ctx.fetch(`${base}/api/v1/transactions?timestamp=eq:${msg.consensusTimestamp}`)
  if (!res.ok) {
    throw new MirrorError(res.status >= 500 ? 'server' : 'bad_response', `Mirror Node returned ${res.status}`, res.status)
  }
  const body = (await res.json().catch(() => {
    throw new MirrorError('bad_response', 'Mirror Node body is not JSON', res.status)
  })) as { transactions?: unknown } | null
  const list = body?.transactions
  if (!Array.isArray(list) || list.length === 0) {
    throw new MirrorError('not_found', `no transaction at ${msg.consensusTimestamp}`, res.status)
  }
  const t = list[0] as { transaction_id?: unknown; consensus_timestamp?: unknown; charged_tx_fee?: unknown; node?: unknown }
  const match = typeof t.transaction_id === 'string' ? MIRROR_TX_ID.exec(t.transaction_id) : null
  if (!match || t.consensus_timestamp !== msg.consensusTimestamp) {
    throw new MirrorError('bad_response', 'transaction does not match the message')
  }
  return {
    txId: `${match[1]}@${match[2]}.${match[3]}`,
    amount: feeOf(t.charged_tx_fee),
    payee: typeof t.node === 'string' ? t.node : null,
  }
}

// shortcut: scans the whole ledger topic, only when a fee is pending or landed, upgrade to a sequence bound if the topic grows large.
async function ledgerFees(ctx: Context): Promise<Map<string, number>> {
  const messages = await fetchTopicMessages(ctx.config.MIRROR_NODE_URL, ctx.config.TOPIC_LEDGER, { fetch: ctx.fetch })
  const out = new Map<string, number>()
  for (const m of messages) {
    const b = m.body as { type?: unknown; kind?: unknown; source?: unknown; tx?: unknown } | null
    if (b?.type === 'ledger' && b.kind === 'cost' && b.source === 'hcs' && typeof b.tx === 'string') {
      out.set(b.tx, m.sequence)
    }
  }
  return out
}

// Marks the fee before publishing. A landed submit that failed to report back is never published again.
async function publishFee(ctx: Context, kv: FeeKv, deps: HcsFeeDeps, tx: TxFee, msg: MirrorMessage): Promise<void> {
  const key = txKey(tx.txId)
  const body = msg.body as { id?: unknown } | null
  const entry: FeeEntry = {
    kind: 'cost',
    source: 'hcs',
    amount: tx.amount,
    unit: 'tinybar',
    payee: tx.payee,
    tx: tx.txId,
    ref: typeof body?.id === 'string' ? body.id : null,
  }
  await kv.set(key, { status: 'pending' })
  let receipt: { sequence: number }
  try {
    receipt = await deps.record(entry)
  } catch (err) {
    if (err instanceof HcsRecordError) {
      ctx.log.warn('hcs fee landed, record fetch failed', { tx: tx.txId })
      await kv.set(key, { status: 'sent', sequence: err.sequence })
      return
    }
    if (err instanceof HcsReceiptError) await kv.set(key, { status: 'landed' })
    throw err
  }
  await kv.set(key, { status: 'sent', sequence: receipt.sequence })
}

// One pass over new round messages: each transaction's fee is recorded once, and the cursor moves only after its record is written.
export async function runHcsFees(ctx: Context, deps: HcsFeeDeps): Promise<void> {
  const kv = deps.kv ?? poolKv(ctx)
  try {
    const afterSequence = (await kv.get<number>(CURSOR)) ?? 0
    const messages = await fetchTopicMessages(ctx.config.MIRROR_NODE_URL, ctx.config.TOPIC_ROUNDS, {
      afterSequence,
      fetch: ctx.fetch,
    })
    let ledger: Map<string, number> | undefined
    for (const msg of messages) {
      const tx = await txOf(ctx, msg)
      const key = txKey(tx.txId)
      const state = await kv.get<FeeState>(key)
      if (state?.status !== 'sent') {
        const onLedger = state ? ((ledger ??= await ledgerFees(ctx)).get(tx.txId) ?? null) : null
        if (onLedger !== null) {
          await kv.set(key, { status: 'sent', sequence: onLedger })
        } else if (state?.status === 'landed') {
          throw new Error(`fee for ${tx.txId} landed but is not on the ledger topic yet`)
        } else {
          await publishFee(ctx, kv, deps, tx, msg)
        }
      }
      await kv.set(CURSOR, msg.sequence)
    }
  } catch (err) {
    ctx.log.error('hcs fee pass failed', { error: err instanceof Error ? err.message : String(err) })
  }
}
