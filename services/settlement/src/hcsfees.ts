import { fetchTopicMessages, MirrorError, type MirrorMessage } from '@ghost/protocol/mirror'
import { getKv, setKv } from '@ghost/store/kv'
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
  record: (entry: FeeEntry) => Promise<unknown>
  kv?: FeeKv
}

const CURSOR = 'hcsfees:cursor'
const txKey = (txId: string) => `hcsfees:${txId}`
const MIRROR_TX_ID = /^(0\.0\.\d+)-(\d+)-(\d{9})$/
const CONSENSUS_TS = /^\d+\.\d{9}$/
const DIGITS = /^\d+$/

const poolKv = (ctx: Context): FeeKv => ({
  get: <T>(key: string) => getKv<T>(ctx.pool(), key),
  set: (key, value) => setKv(ctx.pool(), key, value),
})

function feeOf(value: unknown): string {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value >= 0) return String(value)
  if (typeof value === 'string' && DIGITS.test(value)) return value
  throw new MirrorError('bad_response', 'charged_tx_fee is not a tinybar amount')
}

async function txOf(ctx: Context, msg: MirrorMessage): Promise<{ txId: string; amount: string; payee: string | null }> {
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

// One pass over new round messages: each transaction's fee is recorded once, and the cursor moves only after its record is written.
export async function runHcsFees(ctx: Context, deps: HcsFeeDeps): Promise<void> {
  const kv = deps.kv ?? poolKv(ctx)
  try {
    const afterSequence = (await kv.get<number>(CURSOR)) ?? 0
    const messages = await fetchTopicMessages(ctx.config.MIRROR_NODE_URL, ctx.config.TOPIC_ROUNDS, {
      afterSequence,
      fetch: ctx.fetch,
    })
    for (const msg of messages) {
      const tx = await txOf(ctx, msg)
      if ((await kv.get(txKey(tx.txId))) === null) {
        const body = msg.body as { id?: unknown } | null
        await deps.record({
          kind: 'cost',
          source: 'hcs',
          amount: tx.amount,
          unit: 'tinybar',
          payee: tx.payee,
          tx: tx.txId,
          ref: typeof body?.id === 'string' ? body.id : null,
        })
        await kv.set(txKey(tx.txId), msg.sequence)
      }
      await kv.set(CURSOR, msg.sequence)
    }
  } catch (err) {
    ctx.log.error('hcs fee pass failed', { error: err instanceof Error ? err.message : String(err) })
  }
}
