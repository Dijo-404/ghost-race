import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../lib/api'
import type { CurrentRound, Prices, Round, RoundState } from '../../lib/api.types'
import { POLL_MS, startRacePoll } from './poll'

const NOW = Date.parse('2026-12-05T10:52:50Z')

function round(state: RoundState, id = 'r1'): Round {
  return {
    id,
    state,
    opensAt: '2026-12-05T10:50:00Z',
    closesAt: '2026-12-05T10:55:00Z',
    commit: null,
    openQuote: { price: '1000', quoteId: 'q', ref: { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: '' } },
    closeQuote: null,
    picks: [],
    reveal: null,
    result: null,
    swap: null,
  }
}

function current(id = 'r1'): CurrentRound {
  return {
    id,
    state: 'racing',
    opensAt: '2026-12-05T10:50:00Z',
    entryClosesAt: '2026-12-05T10:50:30Z',
    closesAt: '2026-12-05T10:55:00Z',
    entryFeeTinybar: '0',
    commit: null,
    openQuote: null,
    serverTime: '2026-12-05T10:53:00Z',
  }
}

const down = () =>
  new ApiError({ status: 503, code: 'UPSTREAM_UNAVAILABLE', message: 'Could not reach the API.', hint: 'Try again.', body: null })

function sink() {
  return { view: vi.fn(), error: vi.fn(), clock: vi.fn(), route: vi.fn() }
}

function deps(over: Partial<Parameters<typeof startRacePoll>[0]> = {}) {
  return {
    getCurrentRound: vi.fn(async () => current()),
    getRound: vi.fn(async () => round('racing')),
    getPrices: vi.fn(async (): Promise<Prices> => ({ pair: 'WETH/USDC', samples: [] })),
    account: () => null,
    now: () => NOW,
    ...over,
  }
}

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('startRacePoll', () => {
  it('reads the current round, sets the clock offset and shows the view', async () => {
    const s = sink()
    const d = deps()
    const stop = startRacePoll(d, s)
    await vi.advanceTimersByTimeAsync(0)
    expect(d.getRound).toHaveBeenCalledWith('r1')
    expect(s.clock).toHaveBeenCalledWith(Date.parse('2026-12-05T10:53:00Z') - NOW)
    expect(s.view).toHaveBeenCalledTimes(1)
    expect(s.error).toHaveBeenLastCalledWith(null)
    stop()
  })

  it('keeps polling after an API error and clears it on the next good read', async () => {
    const s = sink()
    let calls = 0
    const getRound = vi.fn(async () => {
      if (++calls === 1) throw down()
      return round('racing')
    })
    const stop = startRacePoll(deps({ getRound }), s)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.error).toHaveBeenLastCalledWith({ message: 'Could not reach the API.', hint: 'Try again.' })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(getRound).toHaveBeenCalledTimes(2)
    expect(s.error).toHaveBeenLastCalledWith(null)
    stop()
  })

  it('retries the current round read when it fails', async () => {
    const s = sink()
    let calls = 0
    const getCurrentRound = vi.fn(async () => {
      if (++calls === 1) throw down()
      return current()
    })
    const stop = startRacePoll(deps({ getCurrentRound }), s)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.view).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(getCurrentRound).toHaveBeenCalledTimes(2)
    expect(s.view).toHaveBeenCalledTimes(1)
    stop()
  })

  it.each(['revealed', 'void'] as const)('routes to the reveal on %s and stops polling', async (state) => {
    const s = sink()
    const d = deps({ getRound: vi.fn(async () => round(state)) })
    const stop = startRacePoll(d, s)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.route).toHaveBeenCalledWith('/reveal/r1')
    await vi.advanceTimersByTimeAsync(POLL_MS * 3)
    expect(d.getRound).toHaveBeenCalledTimes(1)
    stop()
  })

  it('keeps the round id while racing', async () => {
    const d = deps()
    const stop = startRacePoll(d, sink())
    await vi.advanceTimersByTimeAsync(POLL_MS * 2)
    expect(d.getCurrentRound).toHaveBeenCalledTimes(1)
    expect(d.getRound).toHaveBeenCalledTimes(3)
    stop()
  })

  it('reads the current round again after a sealed round and moves to the next one', async () => {
    let rounds = 0
    const d = deps({
      getCurrentRound: vi.fn(async () => current(++rounds === 1 ? 'r1' : 'r2')),
      getRound: vi.fn(async (id: string) => round(id === 'r1' ? 'sealed' : 'racing', id)),
    })
    const stop = startRacePoll(d, sink())
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(d.getCurrentRound).toHaveBeenCalledTimes(2)
    expect(d.getRound).toHaveBeenLastCalledWith('r2')
    stop()
  })

  it('does not start a second read while one is in flight', async () => {
    const d = deps({ getRound: vi.fn(() => new Promise<Round>(() => {})) })
    const stop = startRacePoll(d, sink())
    await vi.advanceTimersByTimeAsync(POLL_MS * 10)
    expect(d.getRound).toHaveBeenCalledTimes(1)
    stop()
  })

  it('keeps the round view and shows the price error while polling on', async () => {
    const s = sink()
    const d = deps({ getPrices: vi.fn(async (): Promise<Prices> => Promise.reject(down())) })
    const stop = startRacePoll(d, s)
    await vi.advanceTimersByTimeAsync(0)
    expect(s.view).toHaveBeenCalledTimes(1)
    expect(s.error).toHaveBeenLastCalledWith({ message: 'Could not reach the API.', hint: 'Try again.' })
    await vi.advanceTimersByTimeAsync(POLL_MS)
    expect(d.getRound).toHaveBeenCalledTimes(2)
    stop()
  })

  it('schedules nothing after unmount', async () => {
    const d = deps()
    const s = sink()
    const stop = startRacePoll(d, s)
    stop()
    await vi.advanceTimersByTimeAsync(POLL_MS * 10)
    expect(d.getRound).not.toHaveBeenCalled()
    expect(s.view).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('drops an in-flight read that lands after unmount', async () => {
    let land!: (r: Round) => void
    const d = deps({ getRound: vi.fn(() => new Promise<Round>((r) => (land = r))) })
    const s = sink()
    const stop = startRacePoll(d, s)
    await vi.advanceTimersByTimeAsync(0)
    stop()
    land(round('racing'))
    await vi.advanceTimersByTimeAsync(POLL_MS * 5)
    expect(s.view).not.toHaveBeenCalled()
    expect(d.getRound).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(0)
  })
})
