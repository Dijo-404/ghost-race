import { afterEach, describe, expect, it, vi } from 'vitest'
import { encodeFunctionData, toFunctionSelector, toHex, zeroAddress } from 'viem'
import { packetToBytes } from 'viem/ens'
import type { RoundStat } from '@ghost/protocol/stats'
import type { FortunesRow, RoundsRow } from '@ghost/store'
import { assertRecordValue, buildRecordValue, RECORD_KEY, SET_TEXT_ABI, writeRecord } from './ens.js'
import { createRecords, snapshotOf, startRecordsLoop, type Snapshot } from './jobs/records.js'
import records from './jobs/records.js'
import { runScheduler } from './rounds.js'

const NAME = 'moth.parent.eth'
const UPDATED = '2026-12-05T10:00:00.000Z'
const RESOLVER = '0x00000000000000000000000000000000000000aa'
const ok = (ghostCorrect: boolean, brier: number): RoundStat => ({ status: 'ok', ghostDir: 'UP', ghostCorrect, brier })

function fakeClients(status: 'success' | 'reverted' = 'success', resolver: string = RESOLVER) {
  const writeContract = vi.fn<(req: Record<string, unknown>) => Promise<`0x${string}`>>(async () => '0xhash')
  const walletClient = { account: { address: '0x1' }, chain: undefined, writeContract }
  const publicClient = {
    getEnsResolver: vi.fn(async () => resolver),
    waitForTransactionReceipt: vi.fn(async () => ({ status })),
  }
  return { walletClient, publicClient, writeContract }
}

describe('buildRecordValue', () => {
  it('writes compact JSON in key order with brier rounded to 3 decimals', () => {
    const value = buildRecordValue({
      record: { w: 12, l: 9, t: 3, n: 24, brier: 0.2307 },
      fortune: { hit: 7, n: 11 },
      updated: UPDATED,
    })
    expect(value).toBe(
      `{"w":12,"l":9,"t":3,"n":24,"brier":0.231,"fortuneHit":"7/11","updated":"${UPDATED}"}`,
    )
  })

  it('writes brier as null when there is no scored round', () => {
    const value = buildRecordValue({
      record: { w: 0, l: 0, t: 0, n: 0, brier: null },
      fortune: { hit: 0, n: 0 },
      updated: UPDATED,
    })
    expect(JSON.parse(value).brier).toBeNull()
    expect(value).toContain('"brier":null')
  })
})

const VALUE = buildRecordValue({
  record: { w: 1, l: 0, t: 0, n: 1, brier: 0.25 },
  fortune: { hit: 0, n: 0 },
  updated: UPDATED,
})

describe('writeRecord', () => {
  it('calls setText with the DNS wire name and the ghostrace.record key only', async () => {
    const { walletClient, publicClient, writeContract } = fakeClients()
    const hash = await writeRecord({ walletClient, publicClient, name: NAME, value: VALUE } as never)
    expect(hash).toBe('0xhash')
    expect(writeContract).toHaveBeenCalledTimes(1)
    const call = writeContract.mock.calls[0]![0] as { address: string; functionName: string; args: unknown[] }
    expect(call.address).toBe(RESOLVER)
    expect(call.functionName).toBe('setText')
    expect(call.args).toEqual([toHex(packetToBytes(NAME)), RECORD_KEY, VALUE])
    expect(RECORD_KEY).toBe('ghostrace.record')
  })

  it('pins the setText selector and keeps setAddr out of the ABI', () => {
    expect(toFunctionSelector('setText(bytes,string,string)')).toBe('0xc7279f88')
    expect(encodeFunctionData({ abi: SET_TEXT_ABI, functionName: 'setText', args: ['0x', 'k', 'v'] }).slice(0, 10)).toBe('0xc7279f88')
    expect(SET_TEXT_ABI.map((item) => item.name)).toEqual(['setText'])
    expect(toFunctionSelector('setAddr(bytes32,address)')).toBe('0xd5fa2b00')
  })

  it('throws when the transaction reverts', async () => {
    const { walletClient, publicClient } = fakeClients('reverted')
    await expect(writeRecord({ walletClient, publicClient, name: NAME, value: VALUE } as never)).rejects.toThrow(/reverted/)
  })

  it('throws without sending when the name has no resolver (zero address)', async () => {
    const { walletClient, publicClient, writeContract } = fakeClients('success', zeroAddress)
    await expect(writeRecord({ walletClient, publicClient, name: NAME, value: VALUE } as never)).rejects.toThrow(
      /no resolver/,
    )
    expect(writeContract).not.toHaveBeenCalled()
  })

  it.each([
    ['not JSON', 'w=1'],
    ['keys out of order', '{"l":0,"w":1,"t":0,"n":1,"brier":null,"fortuneHit":"0/0","updated":"x"}'],
    ['negative count', '{"w":-1,"l":0,"t":0,"n":0,"brier":null,"fortuneHit":"0/0","updated":"x"}'],
    ['brier as string', '{"w":0,"l":0,"t":0,"n":0,"brier":"0.2","fortuneHit":"0/0","updated":"x"}'],
    ['bad fortuneHit', '{"w":0,"l":0,"t":0,"n":0,"brier":null,"fortuneHit":"7-11","updated":"x"}'],
    ['extra key', '{"w":0,"l":0,"t":0,"n":0,"brier":null,"fortuneHit":"0/0","updated":"x","addr":"0x1"}'],
    ['pretty-printed', '{\n"w":0,"l":0,"t":0,"n":0,"brier":null,"fortuneHit":"0/0","updated":"x"}'],
  ])('rejects a %s value before any RPC or write', async (_label, value) => {
    const { walletClient, publicClient, writeContract } = fakeClients()
    await expect(writeRecord({ walletClient, publicClient, name: NAME, value } as never)).rejects.toThrow(/record/)
    expect(publicClient.getEnsResolver).not.toHaveBeenCalled()
    expect(writeContract).not.toHaveBeenCalled()
  })

  it('accepts the record shape from buildRecordValue, including brier null', () => {
    expect(() => assertRecordValue(VALUE)).not.toThrow()
    const empty = buildRecordValue({ record: { w: 0, l: 0, t: 0, n: 0, brier: null }, fortune: { hit: 0, n: 0 }, updated: UPDATED })
    expect(() => assertRecordValue(empty)).not.toThrow()
  })
})

function fakeDeps(initial: Snapshot) {
  const kv = new Map<string, unknown>()
  let snap = initial
  const deps = {
    load: vi.fn(async () => snap),
    getKv: vi.fn(async (key: string) => kv.get(key) ?? null),
    setKv: vi.fn(async (key: string, value: unknown) => {
      kv.set(key, value)
    }),
    write: vi.fn<(value: string) => Promise<void>>(async () => {}),
    clock: () => new Date(UPDATED),
  }
  return { deps, kv, setSnap: (next: Snapshot) => (snap = next) }
}

describe('createRecords', () => {
  const base: Snapshot = { stats: [ok(true, 0.2), ok(false, 0.4)], fortuneHits: [true, false], newest: 'r-2026-12-05T10:00Z' }

  it('writes once for two runs with unchanged stats', async () => {
    const { deps } = fakeDeps(base)
    const tick = createRecords(deps)
    await tick()
    await tick()
    expect(deps.write).toHaveBeenCalledTimes(1)
    expect(deps.load).toHaveBeenCalledTimes(2)
  })

  it('writes again when the stats change', async () => {
    const { deps, setSnap } = fakeDeps(base)
    const tick = createRecords(deps)
    await tick()
    setSnap({ ...base, stats: [...base.stats, ok(true, 0.1)], newest: 'r-2026-12-05T10:05Z' })
    await tick()
    expect(deps.write).toHaveBeenCalledTimes(2)
  })

  it('does nothing when no scored round is newer than the last one', async () => {
    const { deps } = fakeDeps(base)
    const tick = createRecords(deps)
    await tick()
    const lastReads = deps.getKv.mock.calls.filter(([key]) => key === 'ens:last').length
    deps.load.mockClear()
    await tick()
    expect(deps.write).toHaveBeenCalledTimes(1)
    expect(deps.load).toHaveBeenCalledTimes(1)
    expect(deps.getKv.mock.calls.filter(([key]) => key === 'ens:last').length).toBe(lastReads)
    expect(deps.getKv).toHaveBeenCalledWith('ens:last-round')
  })

  it('skips the write when a newer round leaves the stats unchanged, and advances ens:last-round', async () => {
    const { deps, kv, setSnap } = fakeDeps(base)
    const tick = createRecords(deps)
    await tick()
    const newest = 'r-2026-12-05T10:05Z'
    setSnap({ ...base, newest })
    await tick()
    expect(deps.write).toHaveBeenCalledTimes(1)
    expect(deps.setKv).toHaveBeenCalledTimes(3)
    expect(deps.setKv).toHaveBeenLastCalledWith('ens:last-round', newest)
    expect(kv.get('ens:last-round')).toBe(newest)
  })

  it('retries a failed write on the next run and then records the new value', async () => {
    const { deps } = fakeDeps(base)
    deps.write.mockRejectedValueOnce(new Error('rpc down'))
    const tick = createRecords(deps)
    await expect(tick()).rejects.toThrow('rpc down')
    expect(deps.setKv).not.toHaveBeenCalledWith('ens:last-round', expect.anything())
    await tick()
    expect(deps.write).toHaveBeenCalledTimes(2)
    expect(deps.setKv).toHaveBeenCalledWith('ens:last-round', base.newest)
  })
})

describe('startRecordsLoop', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('retries with backoff capped at 5 minutes and keeps running after a failure', async () => {
    vi.useFakeTimers()
    const tick = vi.fn(async () => {
      throw new Error('boom')
    })
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const stop = startRecordsLoop(tick, log)
    await vi.advanceTimersByTimeAsync(0)
    expect(tick).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(30_000)
    expect(tick).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(tick).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    const retries = log.warn.mock.calls.map((call) => (call[1] as { retryMs: number }).retryMs)
    expect(Math.max(...retries)).toBe(5 * 60_000)
    await stop()
  })

  it('keeps the rounds scheduler ticking while records fails and backs off', async () => {
    vi.useFakeTimers()
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const write = vi.fn(async () => {
      throw new Error('rpc down')
    })
    const recordsTick = createRecords({
      load: async () => ({ stats: [ok(true, 0.2)], fortuneHits: [], newest: 'r-2026-12-05T10:00Z' }),
      getKv: async () => null,
      setKv: async () => {},
      write,
      clock: () => new Date(UPDATED),
    })
    const stopRecords = startRecordsLoop(recordsTick, log)
    const lease = { on: vi.fn(), release: vi.fn() }
    const roundsTick = vi.fn(async () => {})
    const stopRounds = runScheduler({ log, lock: async () => lease as never, tick: roundsTick })
    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await stopRecords()
    await stopRounds()
    expect(roundsTick.mock.calls.length).toBeGreaterThanOrEqual(300)
    expect(write).toHaveBeenCalledTimes(4)
    expect(log.warn).toHaveBeenCalledTimes(4)
  })
})

describe('snapshotOf', () => {
  const round = (id: string, fields: Record<string, unknown>) =>
    ({ id, result: null, ghost_dir: null, move_bps: null, brier: null, void_reason: null, ...fields }) as unknown as RoundsRow
  const fortune = (status: string, outcome: string | null) => ({ status, outcome }) as unknown as FortunesRow

  it('maps scored rounds, skips unscored ones, and takes the newest scored id', () => {
    const snap = snapshotOf(
      [
        round('r-2026-12-05T10:10Z', {}),
        round('r-2026-12-05T10:05Z', { result: 'ok', ghost_dir: 'UP', move_bps: 500, brier: '0.2' }),
        round('r-2026-12-05T10:00Z', { result: 'ok', ghost_dir: 'DOWN', move_bps: 500, brier: '0.7' }),
        round('r-2026-12-05T09:55Z', { result: 'void', void_reason: 'quote_unavailable' }),
      ],
      [],
    )
    expect(snap.newest).toBe('r-2026-12-05T10:05Z')
    expect(snap.stats).toEqual([
      { status: 'ok', ghostDir: 'UP', ghostCorrect: true, brier: 0.2 },
      { status: 'ok', ghostDir: 'DOWN', ghostCorrect: false, brier: 0.7 },
      { status: 'void', reason: 'quote_unavailable' },
    ])
  })

  it('counts only non-void fortunes with a hit or miss outcome', () => {
    const snap = snapshotOf([], [
      fortune('revealed', 'hit'),
      fortune('revealed', 'miss'),
      fortune('void', 'hit'),
      fortune('committed', null),
    ])
    expect(snap.fortuneHits).toEqual([true, false])
    expect(snap.newest).toBeNull()
  })
})

describe('records job', () => {
  it('logs one warning and writes nothing when ENS_HOT_KEY is missing', async () => {
    const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
    const pool = vi.fn()
    const result = await records.start({
      config: { ENS_HOT_KEY: '', ENS_NAME: NAME, SEPOLIA_RPC_URL: '' },
      log,
      pool,
    } as never)
    expect(result).toBeUndefined()
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(pool).not.toHaveBeenCalled()
  })
})
