import type { Pool } from 'pg'
import { createPublicClient, createWalletClient, http, type Account, type Chain, type Hex, type Transport, type WalletClient } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import type { FortunesRow, RoundsRow } from '@ghost/store'
import { computeFortuneRecord, computeRecord, type RoundStat } from '@ghost/protocol/stats'
import { sideCorrect } from '@ghost/protocol/score'
import type { Dir, VoidReason } from '@ghost/protocol/types'
import { getKv, setKv } from '@ghost/store/kv'
import { listFortunes } from '@ghost/store/fortunes'
import { listRounds } from '@ghost/store/rounds'
import { buildRecordValue, writeRecord } from '../ens.js'
import type { Job } from '../ctx.js'
import type { Logger } from '../log.js'

const POLL_MS = 30_000
const MAX_BACKOFF_MS = 5 * 60_000

export type Snapshot = { stats: RoundStat[]; fortuneHits: boolean[]; newest: string | null }

// shortcut: local mapping, because roundStatFromRow (#8) is not in @ghost/protocol yet; move it there and delete this.
export function statOf(row: RoundsRow): RoundStat | null {
  if (row.result === null) return null
  if (row.result === 'void') return { status: 'void', reason: row.void_reason as VoidReason }
  const ghostDir = row.ghost_dir as Dir
  return { status: 'ok', ghostDir, ghostCorrect: sideCorrect(ghostDir, row.move_bps as number), brier: Number(row.brier) }
}

export function snapshotOf(rounds: RoundsRow[], fortunes: FortunesRow[]): Snapshot {
  const stats: RoundStat[] = []
  let newest: string | null = null
  for (const row of rounds) {
    const stat = statOf(row)
    if (stat === null) continue
    stats.push(stat)
    if (newest === null || row.id > newest) newest = row.id
  }
  const fortuneHits = fortunes
    .filter((f) => f.status !== 'void' && (f.outcome === 'hit' || f.outcome === 'miss'))
    .map((f) => f.outcome === 'hit')
  return { stats, fortuneHits, newest }
}

type Written = { w: number; l: number; t: number; n: number; brier: number | null; fortuneHit: string }

export type RecordsDeps = {
  load: () => Promise<Snapshot>
  getKv: (key: string) => Promise<unknown>
  setKv: (key: string, value: unknown) => Promise<void>
  write: (value: string) => Promise<void>
  clock: () => Date
}

function same(prev: Written | null, next: Written): boolean {
  return (
    prev !== null &&
    prev.w === next.w &&
    prev.l === next.l &&
    prev.t === next.t &&
    prev.n === next.n &&
    prev.brier === next.brier &&
    prev.fortuneHit === next.fortuneHit
  )
}

// Rounds ids sort by time, so a string compare finds the newest scored round.
export function createRecords(deps: RecordsDeps): () => Promise<void> {
  let pending = false
  return async function tick(): Promise<void> {
    try {
      const snap = await deps.load()
      if (snap.newest === null) return
      const last = (await deps.getKv('ens:last-round')) as string | null
      if (!pending && last !== null && snap.newest <= last) return

      const record = computeRecord(snap.stats)
      const fortune = computeFortuneRecord(snap.fortuneHits)
      const next: Written = {
        w: record.w,
        l: record.l,
        t: record.t,
        n: record.n,
        brier: record.brier,
        fortuneHit: `${fortune.hit}/${fortune.n}`,
      }
      if (!same((await deps.getKv('ens:last')) as Written | null, next)) {
        await deps.write(buildRecordValue({ record, fortune, updated: deps.clock().toISOString() }))
        await deps.setKv('ens:last', next)
      }
      await deps.setKv('ens:last-round', snap.newest)
      pending = false
    } catch (err) {
      pending = true
      throw err
    }
  }
}

export function startRecordsLoop(tick: () => Promise<void>, log: Logger): () => Promise<void> {
  let failures = 0
  let stopped = false
  let timer: ReturnType<typeof setTimeout> | undefined

  async function run(): Promise<void> {
    let wait = POLL_MS
    try {
      await tick()
      failures = 0
    } catch (err) {
      failures++
      wait = Math.min(POLL_MS * 2 ** (failures - 1), MAX_BACKOFF_MS)
      log.warn('ghostrace.record update failed', {
        attempt: failures,
        retryMs: wait,
        error: err instanceof Error ? err.message : String(err),
      })
    }
    if (!stopped) timer = setTimeout(() => void run(), wait)
  }

  void run()

  return async () => {
    stopped = true
    clearTimeout(timer)
  }
}

const records: Job = {
  name: 'records',
  async start(ctx) {
    const hotKey = ctx.config.ENS_HOT_KEY
    if (!hotKey) {
      ctx.log.warn('ENS_HOT_KEY is not set, ghostrace.record is not updated')
      return
    }
    const pool: Pool = ctx.pool()
    const publicClient = createPublicClient({ chain: sepolia, transport: http(ctx.config.SEPOLIA_RPC_URL) })
    let walletClient: WalletClient<Transport, Chain, Account> | undefined
    const tick = createRecords({
      // shortcut: reads all rounds and fortunes with listRounds and listFortunes instead of #8's listAllRounds and listFortuneHits, which are not in the tree yet; switch when #8 lands
      load: async () => snapshotOf(await listRounds(pool), await listFortunes(pool)),
      getKv: (key) => getKv(pool, key),
      setKv: (key, value) => setKv(pool, key, value),
      write: async (value) => {
        walletClient ??= createWalletClient({
          account: privateKeyToAccount(hotKey as Hex),
          chain: sepolia,
          transport: http(ctx.config.SEPOLIA_RPC_URL),
        })
        await writeRecord({ walletClient, publicClient, name: ctx.config.ENS_NAME, value })
      },
      clock: ctx.clock,
    })
    return startRecordsLoop(tick, ctx.log)
  },
}

export default records
