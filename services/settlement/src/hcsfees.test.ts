import { describe, expect, it, vi } from 'vitest'
import { loadConfig } from './config.js'
import { createContext } from './ctx.js'
import { runHcsFees, type FeeEntry, type FeeKv } from './hcsfees.js'
import { createLogger, type Logger } from './log.js'

const MIRROR = 'https://testnet.mirrornode.hedera.com'
const ROUNDS = '0.0.2001'

type Msg = { seq: number; ts: string; id: string }
type Tx = { fee: unknown; node?: string; status?: number; ts?: string }

function fakeMirror(opts: { messages: Msg[]; txs: Record<string, Tx> }) {
  const handler = async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    if (url.pathname === `/api/v1/topics/${ROUNDS}/messages`) {
      const after = Number(url.searchParams.get('sequencenumber')?.replace('gt:', ''))
      const messages = opts.messages
        .filter((m) => m.seq > after)
        .map((m) => ({
          sequence_number: m.seq,
          consensus_timestamp: m.ts,
          message: Buffer.from(JSON.stringify({ v: 1, type: 'quote', id: m.id })).toString('base64'),
        }))
      return json({ messages, links: { next: null } })
    }
    if (url.pathname === '/api/v1/transactions') {
      const ts = url.searchParams.get('timestamp')?.replace('eq:', '') ?? ''
      const tx = opts.txs[ts]
      if (!tx) return json({ transactions: [] })
      if (tx.status) return new Response('boom', { status: tx.status })
      const [sec, nanos] = ts.split('.')
      const t: Record<string, unknown> = {
        transaction_id: `0.0.7-${sec}-${nanos}`,
        consensus_timestamp: tx.ts ?? ts,
        charged_tx_fee: tx.fee,
      }
      if (tx.node !== undefined) t.node = tx.node
      return json({ transactions: [t], links: { next: null } })
    }
    return new Response('not found', { status: 404 })
  }
  return vi.fn(handler) as unknown as typeof fetch & ReturnType<typeof vi.fn>
}

function setup(mirror: Parameters<typeof fakeMirror>[0], log?: Logger) {
  const config = loadConfig({ MIRROR_NODE_URL: MIRROR, TOPIC_ROUNDS: ROUNDS })
  const fetch = fakeMirror(mirror)
  const ctx = createContext(config, { fetch, log: log ?? createLogger(() => {}) })
  const kvMap = new Map<string, unknown>()
  const kv: FeeKv = {
    get: async <T>(key: string) => (kvMap.has(key) ? (kvMap.get(key) as T) : null),
    set: async (key, value) => {
      kvMap.set(key, value)
    },
  }
  const entries: FeeEntry[] = []
  const deps = { kv, record: vi.fn(async (e: FeeEntry) => void entries.push(e)) }
  return { ctx, kvMap, entries, deps, fetch }
}

const T1 = '1764929110.000000001'
const T2 = '1764929120.000000002'
const T3 = '1764929130.000000003'
const THREE: Msg[] = [
  { seq: 1, ts: T1, id: 'r-1' },
  { seq: 2, ts: T2, id: 'r-2' },
  { seq: 3, ts: T3, id: 'r-3' },
]
const TXS: Record<string, Tx> = {
  [T1]: { fee: 1000, node: '0.0.3' },
  [T2]: { fee: '2500', node: '0.0.4' },
  [T3]: { fee: 7, node: '0.0.5' },
}

describe('runHcsFees', () => {
  it('records one tinybar cost per round message with the exact fee', async () => {
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs: TXS })
    await runHcsFees(ctx, deps)
    expect(entries).toEqual([
      { kind: 'cost', source: 'hcs', amount: '1000', unit: 'tinybar', payee: '0.0.3', tx: '0.0.7@1764929110.000000001', ref: 'r-1' },
      { kind: 'cost', source: 'hcs', amount: '2500', unit: 'tinybar', payee: '0.0.4', tx: '0.0.7@1764929120.000000002', ref: 'r-2' },
      { kind: 'cost', source: 'hcs', amount: '7', unit: 'tinybar', payee: '0.0.5', tx: '0.0.7@1764929130.000000003', ref: 'r-3' },
    ])
    expect(kvMap.get('hcsfees:cursor')).toBe(3)
  })

  it('writes no second entry when the same data is read again', async () => {
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs: TXS })
    await runHcsFees(ctx, deps)
    await runHcsFees(ctx, deps)
    kvMap.set('hcsfees:cursor', 0)
    await runHcsFees(ctx, deps)
    expect(entries).toHaveLength(3)
  })

  it('writes payee null when the transaction has no node field', async () => {
    const { ctx, entries, deps } = setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs: { [T1]: { fee: 42 } } })
    await runHcsFees(ctx, deps)
    expect(entries).toEqual([expect.objectContaining({ payee: null, amount: '42' })])
  })

  it('keeps the cursor and logs when the Mirror Node returns 500', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs: { ...TXS, [T1]: { fee: 1, status: 500 } } }, log)
    await runHcsFees(ctx, deps)
    expect(entries).toHaveLength(0)
    expect(kvMap.has('hcsfees:cursor')).toBe(false)
    expect(log.error).toHaveBeenCalledTimes(1)
  })

  it('stops at a bad fee and keeps the cursor before it', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const txs = { ...TXS, [T2]: { fee: -5, node: '0.0.4' } }
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs }, log)
    await runHcsFees(ctx, deps)
    expect(entries.map((e) => e.ref)).toEqual(['r-1'])
    expect(kvMap.get('hcsfees:cursor')).toBe(1)
    expect(log.error).toHaveBeenCalledTimes(1)
  })

  it('rejects a transaction whose timestamp does not match the message', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const txs = { [T1]: { fee: 1, node: '0.0.3', ts: T2 } }
    const { ctx, entries, deps } = setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs }, log)
    await runHcsFees(ctx, deps)
    expect(entries).toHaveLength(0)
    expect(log.error).toHaveBeenCalledTimes(1)
  })
})
