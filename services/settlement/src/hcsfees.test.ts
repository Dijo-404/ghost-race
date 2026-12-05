import { afterEach, describe, expect, it, vi } from 'vitest'
import { loadConfig } from './config.js'
import { createContext } from './ctx.js'
import { createFakeHcs, HcsReceiptError, HcsRecordError } from './hcs.js'
import { feeMessage, runHcsFees, type FeeEntry, type FeeKv } from './hcsfees.js'
import { startHcsFees } from './jobs/hcsfees.js'
import { createLogger, type Logger } from './log.js'
import type { Lease } from './rounds.js'

const MIRROR = 'https://testnet.mirrornode.hedera.com'
const ROUNDS = '0.0.2001'
const LEDGER = '0.0.2002'
const T_LEDGER = '1764929200.000000000'

type Msg = { seq: number; ts: string; id: string }
type Tx = { fee: unknown; node?: string; status?: number; ts?: string }
type Row = { seq: number; ts: string; body: unknown }

function fakeMirror(opts: { messages: Msg[]; txs: Record<string, Tx>; ledger: Row[] }) {
  const handler = async (input: string | URL | Request) => {
    const url = new URL(String(input))
    const json = (body: unknown, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
    const after = Number(url.searchParams.get('sequencenumber')?.replace('gt:', '') ?? 0)
    if (url.pathname === `/api/v1/topics/${ROUNDS}/messages`) {
      const messages = opts.messages
        .filter((m) => m.seq > after)
        .map((m) => ({
          sequence_number: m.seq,
          consensus_timestamp: m.ts,
          message: Buffer.from(JSON.stringify({ v: 1, type: 'quote', id: m.id })).toString('base64'),
        }))
      return json({ messages, links: { next: null } })
    }
    if (url.pathname === `/api/v1/topics/${LEDGER}/messages`) {
      const messages = opts.ledger
        .filter((r) => r.seq > after)
        .map((r) => ({
          sequence_number: r.seq,
          consensus_timestamp: r.ts,
          message: Buffer.from(JSON.stringify(r.body)).toString('base64'),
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

function setup(mirror: { messages: Msg[]; txs: Record<string, Tx> }, log?: Logger) {
  const config = loadConfig({ MIRROR_NODE_URL: MIRROR, TOPIC_ROUNDS: ROUNDS, TOPIC_LEDGER: LEDGER })
  const ledger: Row[] = []
  const fetch = fakeMirror({ ...mirror, ledger })
  const ctx = createContext(config, { fetch, log: log ?? createLogger(() => {}) })
  const kvMap = new Map<string, unknown>()
  const kv: FeeKv = {
    get: async <T>(key: string) => (kvMap.has(key) ? (kvMap.get(key) as T) : null),
    set: async (key, value) => {
      kvMap.set(key, value)
    },
  }
  const entries: FeeEntry[] = []
  // Stands in for hcs.publish: the entry lands on the ledger topic and gets the next sequence.
  const land = (e: FeeEntry): number => {
    entries.push(e)
    ledger.push({ seq: ledger.length + 1, ts: T_LEDGER, body: feeMessage(e) })
    return ledger.length
  }
  const deps = { kv, record: vi.fn(async (e: FeeEntry) => ({ sequence: land(e) })) }
  return { ctx, kvMap, entries, ledger, land, deps, fetch }
}

const T1 = '1764929110.000000001'
const T2 = '1764929120.000000002'
const T3 = '1764929130.000000003'
const THREE: Msg[] = [
  { seq: 1, ts: T1, id: 'r-1' },
  { seq: 2, ts: T2, id: 'r-2' },
  { seq: 3, ts: T3, id: 'r-3' },
]
const T1_TX: Tx = { fee: 1000, node: '0.0.3' }
const TXS: Record<string, Tx> = {
  [T1]: T1_TX,
  [T2]: { fee: '2500', node: '0.0.4' },
  [T3]: { fee: 7, node: '0.0.5' },
}
const TX1 = '0.0.7@1764929110.000000001'
const silent = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() })

afterEach(() => {
  vi.useRealTimers()
})

describe('runHcsFees', () => {
  it('records one tinybar cost per round message with the exact fee', async () => {
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs: TXS })
    await runHcsFees(ctx, deps)
    expect(entries).toEqual([
      { kind: 'cost', source: 'hcs', amount: '1000', unit: 'tinybar', payee: '0.0.3', tx: TX1, ref: 'r-1' },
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
    const log = silent()
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs: { ...TXS, [T1]: { fee: 1, status: 500 } } }, log)
    await runHcsFees(ctx, deps)
    expect(entries).toHaveLength(0)
    expect(kvMap.has('hcsfees:cursor')).toBe(false)
    expect(log.error).toHaveBeenCalledTimes(1)
  })

  it('stops at a bad fee and keeps the cursor before it', async () => {
    const log = silent()
    const txs = { ...TXS, [T2]: { fee: -5, node: '0.0.4' } }
    const { ctx, entries, deps, kvMap } = setup({ messages: THREE, txs }, log)
    await runHcsFees(ctx, deps)
    expect(entries.map((e) => e.ref)).toEqual(['r-1'])
    expect(kvMap.get('hcsfees:cursor')).toBe(1)
    expect(log.error).toHaveBeenCalledTimes(1)
  })

  it('rejects a transaction whose timestamp does not match the message', async () => {
    const log = silent()
    const txs = { [T1]: { fee: 1, node: '0.0.3', ts: T2 } }
    const { ctx, entries, deps } = setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs }, log)
    await runHcsFees(ctx, deps)
    expect(entries).toHaveLength(0)
    expect(log.error).toHaveBeenCalledTimes(1)
  })

  it('does not record a second entry when the publish landed but the record fetch failed', async () => {
    const log = silent()
    const { ctx, entries, deps, kvMap, land } = setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs: { [T1]: T1_TX } }, log)
    deps.record.mockImplementationOnce(async (e: FeeEntry) => {
      land(e)
      throw new HcsRecordError(1, new Error('mirror down'))
    })
    await runHcsFees(ctx, deps)
    kvMap.set('hcsfees:cursor', 0)
    await runHcsFees(ctx, deps)
    expect(deps.record).toHaveBeenCalledTimes(1)
    expect(entries).toHaveLength(1)
    expect(kvMap.get(`hcsfees:${TX1}`)).toEqual({ status: 'sent', sequence: 1 })
  })

  it('does not publish again when the receipt failed after the submit landed', async () => {
    const log = silent()
    const { ctx, entries, deps, kvMap, land } = setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs: { [T1]: T1_TX } }, log)
    deps.record.mockImplementationOnce(async (e: FeeEntry) => {
      land(e)
      throw new HcsReceiptError(TX1, new Error('receipt down'))
    })
    await runHcsFees(ctx, deps)
    expect(log.error).toHaveBeenCalledTimes(1)
    kvMap.set('hcsfees:cursor', 0)
    await runHcsFees(ctx, deps)
    expect(deps.record).toHaveBeenCalledTimes(1)
    expect(entries).toHaveLength(1)
    expect(kvMap.get(`hcsfees:${TX1}`)).toEqual({ status: 'sent', sequence: 1 })
  })

  it('waits and does not publish when a landed receipt failure is not on the ledger yet', async () => {
    const log = silent()
    const { ctx, deps, kvMap } = setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs: { [T1]: T1_TX } }, log)
    deps.record.mockRejectedValue(new HcsReceiptError(TX1, new Error('receipt down')))
    await runHcsFees(ctx, deps)
    await runHcsFees(ctx, deps)
    expect(deps.record).toHaveBeenCalledTimes(1)
    expect(log.error).toHaveBeenCalledTimes(2)
    expect(kvMap.get('hcsfees:cursor')).toBeUndefined()
  })

  it('recovers a fee whose kv write failed after the publish, without a second entry', async () => {
    const log = silent()
    const { ctx, entries, deps, kvMap, kvWrap } = withFlakyKv(setup({ messages: [{ seq: 1, ts: T1, id: 'r-1' }], txs: { [T1]: T1_TX } }, log))
    await runHcsFees(ctx, { ...deps, kv: kvWrap })
    expect(entries).toHaveLength(1)
    expect(kvMap.get('hcsfees:cursor')).toBeUndefined()
    await runHcsFees(ctx, { ...deps, kv: kvWrap })
    expect(deps.record).toHaveBeenCalledTimes(1)
    expect(entries).toHaveLength(1)
    expect(kvMap.get('hcsfees:cursor')).toBe(1)
    expect(kvMap.get(`hcsfees:${TX1}`)).toEqual({ status: 'sent', sequence: 1 })
  })
})

// Fails the first write that marks a fee sent, once.
function withFlakyKv(s: ReturnType<typeof setup>) {
  let failed = false
  const kvWrap: FeeKv = {
    get: s.deps.kv.get,
    set: async (key, value) => {
      if (!failed && (value as { status?: string }).status === 'sent') {
        failed = true
        throw new Error('kv down')
      }
      return s.deps.kv.set(key, value)
    },
  }
  return { ...s, kvWrap }
}

describe('feeMessage', () => {
  it('maps a fee with no payee to a ledger message without a payee key', async () => {
    const hcs = createFakeHcs()
    await hcs.publish(
      'ledger',
      feeMessage({ kind: 'cost', source: 'hcs', amount: '42', unit: 'tinybar', payee: null, tx: TX1, ref: 'r-1' }),
    )
    const [msg] = hcs.messages('ledger')
    expect(msg).toEqual({ v: 1, type: 'ledger', kind: 'cost', source: 'hcs', unit: 'tinybar', amount: '42', tx: TX1, ref: 'r-1' })
    expect(msg).not.toHaveProperty('payee')
  })

  it('keeps the payee when the node is known', async () => {
    const hcs = createFakeHcs()
    await hcs.publish(
      'ledger',
      feeMessage({ kind: 'cost', source: 'hcs', amount: '9', unit: 'tinybar', payee: '0.0.3', tx: TX1, ref: null }),
    )
    expect(hcs.messages('ledger')[0]).toEqual({ v: 1, type: 'ledger', kind: 'cost', source: 'hcs', unit: 'tinybar', amount: '9', payee: '0.0.3', tx: TX1 })
  })
})

describe('startHcsFees', () => {
  const hcsCalls = (fetch: ReturnType<typeof setup>['fetch']) =>
    fetch.mock.calls.filter(([url]) => String(url).includes(`/topics/${ROUNDS}/`)).length

  it('publishes each fee once a minute while it holds the lock, and stops cleanly', async () => {
    vi.useFakeTimers()
    const { ctx, fetch, kvMap, deps } = setup({ messages: THREE, txs: TXS })
    const hcs = createFakeHcs()
    const lease = { on: vi.fn(), release: vi.fn() }
    const stop = startHcsFees(ctx, { hcs, lock: async () => lease as unknown as Lease, kv: deps.kv })

    await vi.advanceTimersByTimeAsync(0)
    expect(hcs.messages('ledger')).toHaveLength(3)
    expect(hcs.messages('ledger')[0]).toEqual({
      v: 1,
      type: 'ledger',
      kind: 'cost',
      source: 'hcs',
      unit: 'tinybar',
      amount: '1000',
      payee: '0.0.3',
      tx: TX1,
      ref: 'r-1',
    })
    expect(kvMap.get('hcsfees:cursor')).toBe(3)
    const passes = hcsCalls(fetch)

    await vi.advanceTimersByTimeAsync(59_000)
    expect(hcsCalls(fetch)).toBe(passes)
    await vi.advanceTimersByTimeAsync(1_000)
    expect(hcsCalls(fetch)).toBe(passes + 1)

    await stop()
    expect(lease.release).toHaveBeenCalledWith(true)
    const after = hcsCalls(fetch)
    await vi.advanceTimersByTimeAsync(300_000)
    expect(hcsCalls(fetch)).toBe(after)
    expect(hcs.messages('ledger')).toHaveLength(3)
  })

  it('runs no pass without the lock', async () => {
    vi.useFakeTimers()
    const { ctx, fetch, deps } = setup({ messages: THREE, txs: TXS })
    const hcs = createFakeHcs()
    const stop = startHcsFees(ctx, { hcs, lock: async () => null, kv: deps.kv })
    await vi.advanceTimersByTimeAsync(120_000)
    expect(fetch).not.toHaveBeenCalled()
    expect(hcs.messages('ledger')).toHaveLength(0)
    await stop()
  })
})
