import { getGhostStats, getHealth, getLedger } from './api'
import type { GhostStats, HcsRef, Health, Ledger } from './api.types'
import { getRecentRounds, type RoundSummary } from './rounds'

export const RECENT_LIMIT = 12

export type ApiStatus = 'operational' | 'degraded' | 'unreachable'
export type Peer = boolean | null

export type Panels = {
  loadedAt: number
  api: ApiStatus
  ghost: Peer
  settlement: Peer
  stats: GhostStats | null
  ledger: Ledger | null
  recent: RoundSummary[] | null
}

export type PanelSource = {
  health: () => Promise<Health>
  ghost: () => Promise<GhostStats>
  ledger: () => Promise<Ledger>
  recent: () => Promise<RoundSummary[]>
}

export const livePanelSource: PanelSource = {
  health: getHealth,
  ghost: getGhostStats,
  ledger: getLedger,
  recent: () => getRecentRounds(RECENT_LIMIT),
}

// GET /api/health also reports the ghost and settlement peers; the shared Health type omits them.
type PeerHealth = Health & { ghost?: boolean; settlement?: boolean }

const settled = <T>(result: PromiseSettledResult<T>): T | null => (result.status === 'fulfilled' ? result.value : null)
const peer = (value: boolean | undefined): Peer => (typeof value === 'boolean' ? value : null)

// Never rejects: each panel that fails shows "No data yet" on its own.
export async function loadPanels(src: PanelSource = livePanelSource, now: () => number = Date.now): Promise<Panels> {
  const loadedAt = now()
  const [health, ghost, ledger, recent] = await Promise.allSettled([src.health(), src.ghost(), src.ledger(), src.recent()])
  const peers = settled(health) as PeerHealth | null
  return {
    loadedAt,
    api: health.status === 'rejected' ? 'unreachable' : health.value.ok ? 'operational' : 'degraded',
    ghost: peer(peers?.ghost),
    settlement: peer(peers?.settlement),
    stats: settled(ghost),
    ledger: settled(ledger),
    recent: settled(recent),
  }
}

export function ghostMove(round: RoundSummary): string | null {
  if (!round.ghostDir) return null
  if (round.result?.status === 'ok') return `${round.ghostDir} ${round.result.moveBps} bps`
  return round.ghostDir
}

export function resultLabel(round: RoundSummary): string {
  if (!round.result) return 'No result yet'
  if (round.result.status === 'void') return 'Void'
  if (round.result.flat) return 'Flat'
  return round.result.ghostCorrect ? 'Ghost correct' : 'Ghost missed'
}

// Recent rounds arrive newest first, so the first commit is the latest one sealed.
export function lastCommit(recent: RoundSummary[] | null): HcsRef | null {
  return recent?.find((r) => r.commit)?.commit ?? null
}
