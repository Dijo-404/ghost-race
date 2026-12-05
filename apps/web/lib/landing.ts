import { getCurrentRound, getGhostStats, getHealth, getLedger, getRound } from './api'
import type { CurrentRound, GhostStats, Health, Ledger, LedgerEntry, Round, RoundState } from './api.types'

export const PROOF_ROUNDS = 5
const TINYBAR_PER_HBAR = 100_000_000n

export type LandingSource = {
  currentRound: () => Promise<CurrentRound>
  ghost: () => Promise<GhostStats>
  health: () => Promise<Health>
  ledger: () => Promise<Ledger>
  round: (id: string) => Promise<Round>
}

export const liveSource: LandingSource = {
  currentRound: getCurrentRound,
  ghost: getGhostStats,
  health: getHealth,
  ledger: getLedger,
  round: (id) => getRound(id),
}

export type ApiStatus = 'operational' | 'degraded' | 'unreachable'

export type ProofRow = { id: string; round: Round | null }

export type LedgerStats = {
  sealed: number
  paidEntries: number
  refunds: number
  refundedTinybar: bigint
}

export type LandingData = {
  loadedAt: number
  serverOffsetMs: number | null
  api: ApiStatus
  round: CurrentRound | null
  ghost: GhostStats | null
  ledger: Ledger | null
  proof: ProofRow[]
  stats: LedgerStats | null
}

export const emptyLanding: LandingData = {
  loadedAt: 0,
  serverOffsetMs: null,
  api: 'unreachable',
  round: null,
  ghost: null,
  ledger: null,
  proof: [],
  stats: null,
}

const settled = <T>(result: PromiseSettledResult<T>): T | null => (result.status === 'fulfilled' ? result.value : null)

export async function loadLanding(src: LandingSource = liveSource, now: () => number = Date.now): Promise<LandingData> {
  const started = now()
  const [round, ghost, health, ledger] = await Promise.allSettled([
    src.currentRound(),
    src.ghost(),
    src.health(),
    src.ledger(),
  ])
  const ledgerData = settled(ledger)
  const ids = ledgerData ? roundIdsByRecency(ledgerData.entries).slice(0, PROOF_ROUNDS) : []
  const rows = await Promise.allSettled(ids.map((id) => src.round(id)))
  return {
    loadedAt: started,
    serverOffsetMs: round.status === 'fulfilled' ? Date.parse(round.value.serverTime) - started : null,
    api: health.status === 'rejected' ? 'unreachable' : health.value.ok ? 'operational' : 'degraded',
    round: settled(round),
    ghost: settled(ghost),
    ledger: ledgerData,
    proof: ids.map((id, i) => ({ id, round: rows[i] ? settled(rows[i]) : null })),
    stats: ledgerData ? statsOf(ledgerData) : null,
  }
}

// Ledger consensus timestamps are "seconds.nanos"; Number keeps the second-level order.
export function roundIdsByRecency(entries: LedgerEntry[]): string[] {
  const newest = new Map<string, number>()
  for (const e of entries) {
    if (!e.ref.startsWith('r-')) continue
    newest.set(e.ref, Math.max(newest.get(e.ref) ?? 0, Number(e.consensusTimestamp)))
  }
  return [...newest].sort((a, b) => b[1] - a[1]).map(([id]) => id)
}

export function statsOf(ledger: Ledger): LedgerStats {
  const entries = ledger.entries.filter((e) => !e.isTeam)
  const refunds = entries.filter((e) => e.source === 'refund' && e.unit === 'tinybar')
  return {
    sealed: new Set(entries.filter((e) => e.source === 'hcs' && e.ref.startsWith('r-')).map((e) => e.ref)).size,
    paidEntries: entries.filter((e) => e.source === 'entry' && e.kind === 'revenue').length,
    refunds: refunds.length,
    refundedTinybar: refunds.reduce((sum, e) => sum + BigInt(e.amountTinybar), 0n),
  }
}

export function hbar(tinybar: string | bigint): string {
  const value = BigInt(tinybar)
  const sign = value < 0n ? '-' : ''
  const abs = value < 0n ? -value : value
  const whole = abs / TINYBAR_PER_HBAR
  const frac = (abs % TINYBAR_PER_HBAR).toString().padStart(8, '0').replace(/0+$/, '')
  return `${sign}${whole}${frac ? `.${frac}` : ''}`
}

const COUNTDOWN_LABEL: Record<RoundState, string> = {
  sealed: 'Opens in',
  entry: 'Entry closes in',
  racing: 'Closes in',
  closed: 'Awaiting reveal',
  revealed: 'Settled',
  void: 'Void',
}

const COUNTDOWN_TARGET: Partial<Record<RoundState, (r: CurrentRound) => string>> = {
  sealed: (r) => r.opensAt,
  entry: (r) => r.entryClosesAt,
  racing: (r) => r.closesAt,
}

export function countdownOf(round: CurrentRound, nowMs: number): { label: string; clock: string | null } {
  const target = COUNTDOWN_TARGET[round.state]
  if (!target) return { label: COUNTDOWN_LABEL[round.state], clock: null }
  const secs = Math.max(0, Math.ceil((Date.parse(target(round)) - nowMs) / 1000))
  const pad = (n: number) => String(n).padStart(2, '0')
  return { label: COUNTDOWN_LABEL[round.state], clock: `${pad(Math.floor(secs / 60))}:${pad(secs % 60)}` }
}

export function utcClock(ms: number): string {
  return new Date(ms).toISOString().slice(11, 19)
}
