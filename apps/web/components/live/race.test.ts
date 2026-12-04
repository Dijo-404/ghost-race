import { moveBps } from '@ghost/protocol/score'
import { describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../lib/api'
import type { Quote, Round, RoundState } from '../../lib/api.types'
import { readRace } from './race'

const SAMPLES = [
  { ts: '2026-12-05T10:50:15Z', price: '3419.3751' },
  { ts: '2026-12-05T10:51:00Z', price: '3401.1' },
  { ts: '2026-12-05T10:55:30Z', price: '3500.0' },
  { ts: '2026-12-05T10:56:10Z', price: '3600.0' },
]

const CLOSE: Quote = { price: '3410.10', quoteId: 'c', ref: { topicId: '0.0.1', sequence: 2, consensusTimestamp: '2.0', url: '' } }

function round(state: RoundState, picks: Round['picks'] = [], closeQuote: Quote | null = null): Round {
  return {
    id: 'r-2026-12-05T10:50Z',
    state,
    opensAt: '2026-12-05T10:50:00Z',
    closesAt: '2026-12-05T10:55:00Z',
    commit: null,
    openQuote: { price: '3412.55', quoteId: 'q', ref: { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: '' } },
    closeQuote,
    picks,
    reveal: null,
    result: null,
    swap: null,
  }
}

const PICK = { player: '0.0.123456', choice: 'DOWN' as const, paymentTx: 'tx', ref: null, outcome: null, refundTx: null }

function deps(r: Round) {
  return {
    getRound: vi.fn(async () => r),
    getPrices: vi.fn(async () => ({ pair: 'WETH/USDC', samples: SAMPLES })),
  }
}

describe('readRace', () => {
  it('routes to the reveal for revealed and void rounds', async () => {
    expect(await readRace('r', null, deps(round('revealed')))).toEqual({ kind: 'reveal' })
    expect(await readRace('r', null, deps(round('void')))).toEqual({ kind: 'reveal' })
  })

  it('keeps polling for entry, racing and closed rounds', async () => {
    for (const state of ['entry', 'racing', 'closed'] as const) {
      const step = await readRace('r', null, deps(round(state)))
      expect(step.kind === 'view' && step.poll).toBe(true)
    }
  })

  it('stops polling for a sealed round', async () => {
    const step = await readRace('r', null, deps(round('sealed')))
    expect(step.kind === 'view' && step.poll).toBe(false)
  })

  it('matches the player pick by account and leaves choice null otherwise', async () => {
    const picked = await readRace('r', '0.0.123456', deps(round('racing', [PICK])))
    expect(picked.kind === 'view' && picked.view.choice).toBe('DOWN')
    const other = await readRace('r', '0.0.999', deps(round('racing', [PICK])))
    expect(other.kind === 'view' && other.view.choice).toBe(null)
  })

  it('builds the move from the open quote and the samples after the open', async () => {
    const step = await readRace('r', null, deps(round('racing')))
    expect(step.kind === 'view' && step.view.move.length).toBe(2)
    expect(step.kind === 'view' && step.view.price.length).toBe(2)
  })

  it('ignores samples after the close and ends on the close quote', async () => {
    const step = await readRace('r', null, deps(round('closed', [], CLOSE)))
    if (step.kind !== 'view') throw new Error('expected a view')
    const closeMs = Date.parse('2026-12-05T10:55:00Z')
    expect(step.view.move.every((p) => p.t <= closeMs)).toBe(true)
    expect(step.view.move.at(-1)).toEqual({ t: closeMs, v: moveBps('3412.55', '3410.10') })
    expect(step.view.price.at(-1)).toEqual({ t: closeMs, v: 3410.1 })
  })

  it('reads an entry round as a view that keeps polling', async () => {
    const step = await readRace('r', null, deps(round('entry')))
    expect(step.kind === 'view' && step.poll).toBe(true)
    expect(step.kind === 'view' && step.view.round.state).toBe('entry')
  })

  it('surfaces a failed round read instead of inventing a view', async () => {
    const failing = { getRound: vi.fn(async () => Promise.reject(new Error('down'))), getPrices: vi.fn() }
    await expect(readRace('r', null, failing)).rejects.toThrow('down')
  })

  it('keeps the round view when the price history is down', async () => {
    const down = new ApiError({ status: 503, code: 'UPSTREAM_UNAVAILABLE', message: 'Prices are down.', hint: 'Try again.', body: null })
    const step = await readRace('r', null, { getRound: deps(round('racing')).getRound, getPrices: vi.fn(async () => Promise.reject(down)) })
    if (step.kind !== 'view') throw new Error('expected a view')
    expect(step.view.round.state).toBe('racing')
    expect(step.view.move).toEqual([])
    expect(step.error).toEqual({ message: 'Prices are down.', hint: 'Try again.' })
    expect(step.poll).toBe(true)
  })

  it('names the price history when a non-API error hits the price read', async () => {
    const step = await readRace('r', null, { getRound: deps(round('racing')).getRound, getPrices: vi.fn(async () => Promise.reject(new Error('socket'))) })
    expect(step.kind === 'view' && step.error?.message).toBe('Could not load the price history.')
  })

  it('skips a malformed in-window sample and reports it', async () => {
    const samples = [
      { ts: '2026-12-05T10:50:15Z', price: '3419.3751' },
      { ts: '2026-12-05T10:51:00Z', price: '1e3' },
    ]
    const step = await readRace('r', null, { getRound: deps(round('racing')).getRound, getPrices: vi.fn(async () => ({ pair: 'WETH/USDC', samples })) })
    if (step.kind !== 'view') throw new Error('expected a view')
    expect(step.view.move).toHaveLength(1)
    expect(step.view.price).toHaveLength(1)
    expect(step.error?.message).toBe('Some price samples were skipped.')
  })

  it('reports no error when every sample is usable', async () => {
    const step = await readRace('r', null, deps(round('racing')))
    expect(step.kind === 'view' && step.error).toBe(null)
  })
})
