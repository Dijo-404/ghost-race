import { describe, expect, it } from 'vitest'
import type { GhostStats, Health, Ledger } from './api.types'
import { ghostMove, lastCommit, loadPanels, resultLabel, type PanelSource } from './dashboard'
import type { RoundSummary } from './rounds'

const COMMIT = { topicId: '0.0.7001', sequence: 9, consensusTimestamp: '1764929100.000000000', url: 'https://hashscan.io/testnet/topic/0.0.7001?s=9' }
const STATS = { record: { w: 2, l: 1, t: 0, n: 3, brier: 0.2, fortuneHit: '1/2', updated: null } } as unknown as GhostStats
const LEDGER = { entries: [], totals: { revenueTinybar: '100', costTinybar: '40', netTinybar: '60', gasCostWei: '0', distinctOutsidePayers: 0 } } as unknown as Ledger

function round(over: Partial<RoundSummary> = {}): RoundSummary {
  return { id: 'r-1', state: 'revealed', opensAt: '', closesAt: '', commit: null, ghostDir: null, result: null, resultRef: null, ...over }
}

function source(over: Partial<PanelSource> = {}): PanelSource {
  return {
    health: async () => ({ ok: true, version: '0.1.0', db: true, mirror: true, ghost: true, settlement: false }) as Health,
    ghost: async () => STATS,
    ledger: async () => LEDGER,
    recent: async () => [round({ commit: COMMIT })],
    ...over,
  }
}

const boom = async (): Promise<never> => {
  throw new Error('down')
}

describe('loadPanels', () => {
  it('reads the API status and the ghost and settlement peers from health', async () => {
    const panels = await loadPanels(source(), () => 5)
    expect(panels).toMatchObject({ loadedAt: 5, api: 'operational', ghost: true, settlement: false })
    expect(panels.stats).toBe(STATS)
    expect(panels.ledger).toBe(LEDGER)
    expect(panels.recent).toHaveLength(1)
  })

  it('reports degraded when health answers not ok', async () => {
    const panels = await loadPanels(source({ health: async () => ({ ok: false, version: '0', db: true, mirror: false }) }))
    expect(panels.api).toBe('degraded')
    expect(panels.ghost).toBeNull()
  })

  it('reports unreachable and empty panels when every source fails', async () => {
    const panels = await loadPanels({ health: boom, ghost: boom, ledger: boom, recent: boom })
    expect(panels).toMatchObject({ api: 'unreachable', ghost: null, settlement: null, stats: null, ledger: null, recent: null })
  })

  it('keeps the other panels when only the ledger fails', async () => {
    const panels = await loadPanels(source({ ledger: boom }))
    expect(panels.ledger).toBeNull()
    expect(panels.stats).toBe(STATS)
    expect(panels.api).toBe('operational')
  })
})

describe('round labels', () => {
  it('shows the ghost direction and the move once the round is scored', () => {
    expect(ghostMove(round({ ghostDir: 'UP', result: { status: 'ok', moveBps: 42, flat: false, ghostCorrect: true } }))).toBe('UP 42 bps')
  })

  it('shows only the direction while the move is void, and nothing while sealed', () => {
    expect(ghostMove(round({ ghostDir: 'DOWN', result: { status: 'void', moveBps: null, flat: null, ghostCorrect: null } }))).toBe('DOWN')
    expect(ghostMove(round({ ghostDir: null }))).toBeNull()
  })

  it('names each result without inventing one', () => {
    expect(resultLabel(round())).toBe('No result yet')
    expect(resultLabel(round({ result: { status: 'void', moveBps: null, flat: null, ghostCorrect: null } }))).toBe('Void')
    expect(resultLabel(round({ result: { status: 'ok', moveBps: 0, flat: true, ghostCorrect: false } }))).toBe('Flat')
    expect(resultLabel(round({ result: { status: 'ok', moveBps: 9, flat: false, ghostCorrect: true } }))).toBe('Ghost correct')
    expect(resultLabel(round({ result: { status: 'ok', moveBps: 9, flat: false, ghostCorrect: false } }))).toBe('Ghost missed')
  })

  it('takes the newest commit and nothing when no round has one', () => {
    expect(lastCommit([round({ id: 'a' }), round({ id: 'b', commit: COMMIT })])).toBe(COMMIT)
    expect(lastCommit([round()])).toBeNull()
    expect(lastCommit(null)).toBeNull()
  })
})
