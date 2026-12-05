// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../lib/api'
import type { CurrentRound, PickResponse, Prices } from '../../lib/api.types'
import { payEntry, type PayState } from '../../lib/pay'
import type { PickView } from './RaceHome'
import {
  createPicker,
  currentOwner,
  lockedPicks,
  loadRound,
  MOCK_PLAYER,
  noticeOf,
  pickShown,
  pickView,
  priceSeries,
  readLocks,
  recordPick,
  resolvePlayer,
  writeLocks,
  type PickBook,
} from './state'

const ROUND_ID = 'r-2026-12-05T10:55Z'

const QUOTE = {
  price: '61234.5',
  quoteId: 'q-1',
  ref: { topicId: '0.0.7001', sequence: 7, consensusTimestamp: '1764929100.000000000', url: 'https://hashscan.io/testnet/topic/0.0.7001?s=7' },
}

function round(over: Partial<CurrentRound> = {}): CurrentRound {
  return {
    id: 'r-2026-12-05T10:55Z',
    state: 'entry',
    opensAt: '2026-12-05T10:55:00Z',
    entryClosesAt: '2026-12-05T10:56:00Z',
    closesAt: '2026-12-05T11:00:00Z',
    entryFeeTinybar: '50000000',
    commit: null,
    openQuote: QUOTE,
    serverTime: '2026-12-05T10:55:12Z',
    ...over,
  }
}

function apiError(status: number, code: ApiError['code'], message: string, hint: string): ApiError {
  return new ApiError({ status, code, message, hint, body: null })
}

const SAMPLES: Prices['samples'] = [
  { ts: '2026-12-05T10:54:00.000Z', price: '61000.0' },
  { ts: '2026-12-05T10:55:00.000Z', price: '61100.5' },
]

describe('loadRound', () => {
  it('returns the clock offset from the server time and the price samples', async () => {
    const loaded = await loadRound({
      getCurrentRound: async () => round({ serverTime: '2026-12-05T10:55:10Z' }),
      getPrices: async () => ({ pair: 'BTC/USD', samples: SAMPLES }),
      now: () => Date.parse('2026-12-05T10:55:00Z'),
    })
    expect(loaded.offset).toBe(10_000)
    expect(loaded.samples).toEqual(SAMPLES)
  })

  it('keeps the round when the price fetch fails so the chart can fall back to the quote', async () => {
    const loaded = await loadRound({
      getCurrentRound: async () => round(),
      getPrices: async () => {
        throw new Error('down')
      },
      now: () => Date.parse('2026-12-05T10:55:12Z'),
    })
    expect(loaded.round.id).toBe('r-2026-12-05T10:55Z')
    expect(loaded.samples).toBeNull()
  })

  it('rejects when the round fetch fails', async () => {
    await expect(
      loadRound({
        getCurrentRound: async () => {
          throw apiError(0, 'UPSTREAM_UNAVAILABLE', 'Could not reach the API.', 'Try again.')
        },
        getPrices: async () => ({ pair: 'BTC/USD', samples: [] }),
        now: () => 0,
      }),
    ).rejects.toThrow('Could not reach the API.')
  })
})

describe('priceSeries', () => {
  it('maps the history samples to chart points', () => {
    expect(priceSeries(SAMPLES, QUOTE)).toEqual([
      { t: Date.parse('2026-12-05T10:54:00Z'), v: 61000 },
      { t: Date.parse('2026-12-05T10:55:00Z'), v: 61100.5 },
    ])
  })

  it('falls back to the open quote when the history is unavailable', () => {
    expect(priceSeries(null, QUOTE)).toEqual([{ t: 1764929100 * 1000, v: 61234.5 }])
    expect(priceSeries([], QUOTE)).toEqual([{ t: 1764929100 * 1000, v: 61234.5 }])
  })

  it('draws nothing without history or a quote', () => {
    expect(priceSeries(null, null)).toEqual([])
  })

  it('drops samples that are not numbers', () => {
    const bad: Prices['samples'] = [
      { ts: 'not a date', price: '1' },
      { ts: '2026-12-05T10:54:00.000Z', price: 'NaN?' },
      { ts: '2026-12-05T10:55:00.000Z', price: '2' },
    ]
    expect(priceSeries(bad, null)).toEqual([{ t: Date.parse('2026-12-05T10:55:00Z'), v: 2 }])
  })
})

describe('resolvePlayer', () => {
  const base = {
    session: () => null,
    connect: async () => ({ accountId: '0.0.42' }),
    walletConfigured: false,
    devAccount: '',
    useMock: false,
  }

  it('uses the connected wallet first', async () => {
    expect(await resolvePlayer({ ...base, session: () => ({ accountId: '0.0.1234' }), devAccount: '0.0.9999' })).toBe('0.0.1234')
  })

  it('connects the wallet before the pick when one is configured, so the payer is the player', async () => {
    expect(await resolvePlayer({ ...base, walletConfigured: true, devAccount: '0.0.9999' })).toBe('0.0.42')
  })

  it('returns null when the wallet connect fails, even with a dev account set', async () => {
    const connect = async () => {
      throw new Error('rejected')
    }
    expect(await resolvePlayer({ ...base, walletConfigured: true, connect, devAccount: '0.0.9999' })).toBeNull()
  })

  it('uses the dev player account when no wallet is configured', async () => {
    expect(await resolvePlayer({ ...base, devAccount: '0.0.9999' })).toBe('0.0.9999')
  })

  it('uses the mock player in mock mode without a dev account', async () => {
    expect(await resolvePlayer({ ...base, useMock: true })).toBe(MOCK_PLAYER)
  })

  it('uses the mock player in mock mode without a wallet, even when one is configured', async () => {
    const connect = vi.fn(async () => ({ accountId: '0.0.42' }))
    expect(await resolvePlayer({ ...base, useMock: true, walletConfigured: true, connect })).toBe(MOCK_PLAYER)
    expect(connect).not.toHaveBeenCalled()
  })

  it('returns null when nothing is set', async () => {
    expect(await resolvePlayer(base)).toBeNull()
  })
})

describe('currentOwner', () => {
  const base = { session: () => null, walletConfigured: false, devAccount: '', useMock: false }

  it('is the session account, then the mock or dev player, and nothing while a wallet is awaited', () => {
    expect(currentOwner({ ...base, session: () => ({ accountId: '0.0.1' }), useMock: true })).toBe('0.0.1')
    expect(currentOwner({ ...base, useMock: true })).toBe(MOCK_PLAYER)
    expect(currentOwner({ ...base, walletConfigured: true, devAccount: '0.0.9' })).toBeNull()
    expect(currentOwner({ ...base, devAccount: '0.0.9' })).toBe('0.0.9')
  })

  it('matches the player resolvePlayer picks without connecting', async () => {
    const connect = vi.fn(async () => ({ accountId: '0.0.42' }))
    const deps = { ...base, walletConfigured: true, connect, useMock: true, devAccount: '0.0.9' }
    expect(currentOwner(deps)).toBe(await resolvePlayer(deps))
    expect(connect).toHaveBeenCalledTimes(0)
  })
})

describe('pickView', () => {
  const sent = (owner: string | null, roundId = 'r-2026-12-05T10:55Z') => recordPick({}, roundId, owner, { status: 'sent' })

  it('drops a pick when the round ID changes', () => {
    expect(pickView(sent('0.0.1'), round({ id: 'r-new' }), '0.0.1')).toEqual({ status: 'idle' })
    expect(pickView(sent('0.0.1'), round({ id: 'r-2026-12-05T10:55Z' }), '0.0.1')).toMatchObject({ status: 'sent' })
  })

  it('never shows account A pick to account B, or to no account', () => {
    expect(pickView(sent('0.0.1'), round(), '0.0.2')).toEqual({ status: 'idle' })
    expect(pickView(sent('0.0.1'), round(), null)).toEqual({ status: 'idle' })
  })

  it('keeps account A paid lock when B picks and A returns', () => {
    let book = recordPick({}, ROUND_ID, '0.0.1', { status: 'failed', paid: true, message: 'Do not pay again.' })
    book = recordPick(book, ROUND_ID, '0.0.2', { status: 'sent' })
    expect(pickView(book, round(), '0.0.2')).toMatchObject({ status: 'sent' })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'failed', paid: true })
  })

  it('does not show a pick made with no account to a connected account', () => {
    expect(pickView(recordPick({}, ROUND_ID, null, { status: 'failed' }), round(), '0.0.2')).toEqual({ status: 'idle' })
  })

  it('shows an in-flight pick made before the account was known to the account that connects for it', () => {
    const book = recordPick({}, ROUND_ID, null, { status: 'sending' })
    expect(pickView(book, round(), '0.0.2')).toMatchObject({ status: 'sending' })
    expect(pickView(book, round(), null)).toMatchObject({ status: 'sending' })
  })

  it('moves an in-flight pick to its owner once the player resolves', () => {
    let book = recordPick({}, ROUND_ID, null, { status: 'sending' })
    book = recordPick(book, ROUND_ID, '0.0.2', { status: 'sending', message: 'Confirm the payment in HashPack.' })
    expect(Object.keys(book)).toHaveLength(1)
    expect(pickView(book, round(), '0.0.2')).toMatchObject({ status: 'sending', message: 'Confirm the payment in HashPack.' })
  })

  it('is idle with no pick or no round', () => {
    expect(pickView({}, round(), '0.0.1')).toEqual({ status: 'idle' })
    expect(pickView(sent('0.0.1'), null, '0.0.1')).toEqual({ status: 'idle' })
  })
})

describe('locks across a reload', () => {
  beforeEach(() => sessionStorage.clear())

  it('keeps a paid lock for the round on screen only', () => {
    let book = recordPick({}, ROUND_ID, '0.0.1', { status: 'failed', paid: true })
    book = recordPick(book, ROUND_ID, '0.0.2', { status: 'sending' })
    book = recordPick(book, 'r-other', '0.0.1', { status: 'sent' })
    writeLocks(book, ROUND_ID)
    const restored = readLocks()
    expect(Object.values(restored).map((p) => [p.owner, p.status])).toEqual([['0.0.1', 'failed']])
    expect(pickView(restored, round(), '0.0.1')).toMatchObject({ status: 'failed', paid: true })
    expect(pickView(restored, round(), '0.0.2')).toEqual({ status: 'idle' })
  })

  it('reads nothing from a corrupted value', () => {
    sessionStorage.setItem('ghost-race:picks', '{not json')
    expect(readLocks()).toEqual({})
  })
})

describe('noticeOf', () => {
  it('uses the API message and hint for an ApiError', () => {
    const err = apiError(409, 'ENTRY_CLOSED', 'The entry window is closed.', 'Wait for the next round.')
    expect(noticeOf(err, { message: 'x', hint: 'y' })).toEqual({
      message: 'The entry window is closed.',
      hint: 'Wait for the next round.',
    })
  })

  it('uses the fallback for any other error', () => {
    expect(noticeOf(new Error('boom'), { message: 'Fallback.', hint: 'Try again.' })).toEqual({
      message: 'Fallback.',
      hint: 'Try again.',
    })
  })
})

function recorder() {
  const seen: PickView[] = []
  const owners: (string | null)[] = []
  return {
    seen,
    owners,
    report: (owner: string | null, p: PickView) => {
      owners.push(owner)
      seen.push(p)
    },
  }
}

describe('createPicker', () => {
  it('files every result under the owner resolved before paying, not a later account', async () => {
    let finish: (r: PickResponse) => void = () => {}
    const payEntry = vi.fn(
      (_id: string, _body: unknown, onState: (s: PayState) => void) =>
        new Promise<PickResponse>((resolve) => {
          onState({ step: 'settling', message: null })
          finish = resolve
        }),
    )
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { owners, report } = recorder()
    const pending = choose(round(), 'UP', report)
    await vi.waitFor(() => expect(payEntry).toHaveBeenCalled())
    finish({ pick: { id: 'p', player: '0.0.1', choice: 'UP', paymentTx: 'tx' } })
    await pending
    expect(owners).toEqual([null, '0.0.1', '0.0.1'])
  })

  it('reports the first sending with no owner until the player resolves', async () => {
    let resolveOwner: (p: string) => void = () => {}
    const choose = createPicker({
      payEntry: vi.fn(async (): Promise<PickResponse> => ({ pick: { id: 'p', player: '0.0.2', choice: 'UP', paymentTx: 'tx' } })),
      player: () => new Promise<string>((resolve) => (resolveOwner = resolve)),
    })
    const { seen, owners, report } = recorder()
    const pending = choose(round(), 'UP', report)
    expect(seen).toEqual([{ status: 'sending' }])
    expect(owners).toEqual([null])
    resolveOwner('0.0.2')
    await pending
    expect(owners).toEqual([null, '0.0.2'])
  })

  it('keeps the paid flag on a sending report once HBAR is committed', async () => {
    const payEntry = vi.fn(async (_id: string, _body: unknown, onState: (s: PayState) => void): Promise<PickResponse> => {
      onState({ step: 'settling', message: null })
      throw new Error('stuck')
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen).toEqual(
      expect.arrayContaining([expect.objectContaining({ status: 'sending', message: 'Settling your payment.', paid: true })]),
    )
  })

  it('sends the pick with the player and reports the payment steps', async () => {
    const payEntry = vi.fn(async (_id: string, _body: unknown, onState: (s: PayState) => void): Promise<PickResponse> => {
      onState({ step: 'connecting', message: null })
      onState({ step: 'signing', message: null })
      onState({ step: 'settled', message: null })
      return { pick: { id: 'p', player: '0.0.1', choice: 'UP', paymentTx: 'tx' } }
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(payEntry).toHaveBeenCalledWith('r-2026-12-05T10:55Z', { choice: 'UP', player: '0.0.1' }, expect.any(Function))
    expect(seen).toEqual([
      { status: 'sending' },
      { status: 'sending', message: 'Connecting your wallet.' },
      { status: 'sending', message: 'Confirm the payment in HashPack.' },
      { status: 'sent' },
    ])
  })

  it('refuses to pay without a player account', async () => {
    const payEntry = vi.fn()
    const choose = createPicker({ payEntry, player: async () => null })
    const { seen, report } = recorder()
    await choose(round(), 'DOWN', report)
    expect(payEntry).not.toHaveBeenCalled()
    expect(seen.at(-1)).toEqual(expect.objectContaining({ status: 'failed', message: 'No player account.', needsWallet: true }))
  })

  it('reaches pickRound on the first tap in mock mode', async () => {
    const pickRound = vi.fn(async (_id: string, _body: unknown, _header?: string): Promise<PickResponse> => {
      throw apiError(402, 'UNKNOWN', 'The API returned HTTP 402.', 'Payment is required.')
    })
    const connectWallet = async () => {
      throw new Error('no wallet in test')
    }
    const player = () =>
      resolvePlayer({ session: () => null, connect: connectWallet, walletConfigured: false, devAccount: '', useMock: true })
    const choose = createPicker({
      payEntry: (id, body, onState) => payEntry(id, body, onState, { pickRound, connectWallet }),
      player,
    })
    await choose(round(), 'UP', () => {})
    expect(pickRound).toHaveBeenCalledTimes(1)
    expect(pickRound.mock.calls[0]?.[1]).toEqual({ choice: 'UP', player: MOCK_PLAYER })
  })

  it('keeps the round locked after HBAR left the wallet and the API failed to confirm', async () => {
    const payEntry = vi.fn(async (_id: string, _body: unknown, onState: (s: PayState) => void): Promise<PickResponse> => {
      onState({ step: 'signing', message: null })
      onState({ step: 'settling', message: null })
      onState({ step: 'failed', message: 'The payment was sent but the API could not confirm it. Do not pay again.' })
      throw new Error('unconfirmed')
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual(expect.objectContaining({ status: 'failed', paid: true }))
    expect(payEntry).toHaveBeenCalledTimes(1)
  })

  it('unlocks the round when the retry is answered not settled after signing', async () => {
    const payEntry = vi.fn(async (_id: string, _body: unknown, onState: (s: PayState) => void): Promise<PickResponse> => {
      onState({ step: 'signing', message: null })
      onState({ step: 'settling', message: null })
      onState({ step: 'failed', message: "Payment didn't settle, your entry wasn't taken. Try again.", notTaken: true })
      throw new Error('not settled')
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual(
      expect.objectContaining({ status: 'failed', paid: false, message: "Payment didn't settle, your entry wasn't taken. Try again." }),
    )
  })

  it('does not mark a failure before the payment as paid', async () => {
    const payEntry = vi.fn(async (_id: string, _body: unknown, onState: (s: PayState) => void): Promise<PickResponse> => {
      onState({ step: 'failed', message: 'You cancelled the payment in HashPack. Nothing was charged.' })
      throw new Error('cancelled')
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)?.paid).toBe(false)
  })

  it('does nothing outside the entry window', async () => {
    const payEntry = vi.fn()
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    await choose(round({ state: 'racing' }), 'UP', () => {})
    expect(payEntry).not.toHaveBeenCalled()
  })

  it('ignores a second tap while the first pick is in flight', async () => {
    let finish: () => void = () => {}
    const payEntry = vi.fn(
      () =>
        new Promise<PickResponse>((resolve) => {
          finish = () => resolve({ pick: { id: 'p', player: '0.0.1', choice: 'UP', paymentTx: 'tx' } })
        }),
    )
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const first = choose(round(), 'UP', () => {})
    await choose(round(), 'DOWN', () => {})
    expect(payEntry).toHaveBeenCalledTimes(1)
    finish()
    await first
    payEntry.mockResolvedValueOnce({ pick: { id: 'p', player: '0.0.1', choice: 'DOWN', paymentTx: 'tx' } })
    await choose(round(), 'DOWN', () => {})
    expect(payEntry).toHaveBeenCalledTimes(2)
  })

  it('turns a 402 with no usable payment terms into a plain-words message', async () => {
    const pickRound = async () => {
      throw apiError(402, 'UNKNOWN', 'The API returned HTTP 402.', 'Payment is required.')
    }
    const choose = createPicker({
      payEntry: (id, body, onState) => payEntry(id, body, onState, { pickRound }),
      player: async () => '0.0.1',
    })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual(expect.objectContaining({ status: 'failed', message: 'The payment request was refused. Nothing was charged.' }))
  })

  it('turns a closed entry window into a plain-words message', async () => {
    const pickRound = async () => {
      throw apiError(409, 'ENTRY_CLOSED', 'The entry window is closed.', 'Wait for the next round.')
    }
    const choose = createPicker({
      payEntry: (id, body, onState) => payEntry(id, body, onState, { pickRound }),
      player: async () => '0.0.1',
    })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual(expect.objectContaining({ status: 'failed', message: 'The entry window closed. Wait for the next round.' }))
  })
})

describe('pick locks', () => {
  beforeEach(() => sessionStorage.clear())

  it('never lets an unpaid attempt or a new sending replace a paid or sent lock', () => {
    let book = recordPick({}, ROUND_ID, '0.0.1', { status: 'failed', paid: true, message: 'Do not pay again.' })
    book = recordPick(book, ROUND_ID, '0.0.1', { status: 'failed', message: 'Could not send your pick.' })
    book = recordPick(book, ROUND_ID, '0.0.1', { status: 'sending' })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'failed', paid: true, message: 'Do not pay again.' })
    book = recordPick(book, ROUND_ID, '0.0.2', { status: 'sent' })
    book = recordPick(book, ROUND_ID, '0.0.2', { status: 'sending' })
    expect(pickView(book, round(), '0.0.2')).toMatchObject({ status: 'sent' })
  })

  it('turns a restored sending paid entry into the unconfirmed failure', () => {
    writeLocks(recordPick({}, ROUND_ID, '0.0.1', { status: 'sending', paid: true, message: 'Settling your payment.' }), ROUND_ID)
    expect(pickView(readLocks(), round(), '0.0.1')).toEqual({
      status: 'failed',
      paid: true,
      message: 'The payment was sent but the API could not confirm it. Do not pay again. Check HashPack first.',
      roundId: ROUND_ID,
      owner: '0.0.1',
    })
  })

  it('reads nothing from a malformed entry', () => {
    sessionStorage.setItem('ghost-race:picks', JSON.stringify({ x: null }))
    expect(readLocks()).toEqual({})
  })

  it('holds the round with no account while a lock exists for it, and only in entry', () => {
    const book = recordPick({}, ROUND_ID, '0.0.1', { status: 'sent' })
    expect(pickShown(book, round(), null, true)).toEqual({ status: 'sending', message: 'Checking your wallet.' })
    expect(pickShown(book, round({ state: 'racing' }), null, true)).toEqual({ status: 'idle' })
    expect(pickShown(book, round(), '0.0.2', true)).toEqual({ status: 'idle' })
    expect(pickShown({}, round(), null, true)).toEqual({ status: 'idle' })
  })

  it('asks for a wallet instead of checking one once restoring is over, and keeps UP held', () => {
    const book = recordPick({}, ROUND_ID, '0.0.1', { status: 'sent' })
    expect(pickShown(book, round(), null, false)).toEqual({
      status: 'failed',
      message: 'Connect your wallet to continue.',
      needsWallet: true,
      locked: true,
    })
    expect(pickShown({}, round(), null, false)).toEqual({ status: 'idle' })
  })

  it('releases a sending lock when the payment was not taken', () => {
    let book = recordPick({}, ROUND_ID, '0.0.1', { status: 'sending', paid: true, message: 'Settling your payment.' })
    book = recordPick(book, ROUND_ID, '0.0.1', { status: 'failed', paid: false, message: "Payment didn't settle.", release: true })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'failed', paid: false, message: "Payment didn't settle." })
    expect(pickView(book, round(), '0.0.1')).not.toHaveProperty('release')
  })

  it('does not release a paid or sent lock on a plain unpaid failure', () => {
    let book = recordPick({}, ROUND_ID, '0.0.1', { status: 'sending', paid: true })
    book = recordPick(book, ROUND_ID, '0.0.1', { status: 'failed', paid: false, message: 'Could not send your pick.' })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'sending', paid: true })
    book = recordPick({}, ROUND_ID, '0.0.1', { status: 'sent' })
    book = recordPick(book, ROUND_ID, '0.0.1', { status: 'failed', paid: false, release: true })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'sent' })
  })

  it('keeps an already-picked lock when a plain failure follows', () => {
    let book = recordPick({}, ROUND_ID, '0.0.1', { status: 'failed', locked: true, message: 'You already picked this round.' })
    book = recordPick(book, ROUND_ID, '0.0.1', { status: 'failed', message: 'Could not send your pick.' })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'failed', locked: true })
  })

  it('does not pay again when the account already has a paid or sent pick for the round', async () => {
    const payEntry = vi.fn()
    const book = recordPick({}, ROUND_ID, '0.0.1', { status: 'failed', paid: true, message: 'Do not pay again.' })
    const choose = createPicker({ payEntry, player: async () => '0.0.1', book: () => book })
    const { seen, owners, report } = recorder()
    await choose(round(), 'UP', report)
    expect(payEntry).not.toHaveBeenCalled()
    expect(owners.at(-1)).toBe('0.0.1')
    expect(seen.at(-1)).toMatchObject({ status: 'failed', paid: true, message: 'Do not pay again.' })
  })

  it('pays for an account with no lock on the round, even if another account holds one', async () => {
    const payEntry = vi.fn(async (): Promise<PickResponse> => ({ pick: { id: 'p', player: '0.0.2', choice: 'UP', paymentTx: 'tx' } }))
    const book = recordPick({}, ROUND_ID, '0.0.1', { status: 'sent' })
    const choose = createPicker({ payEntry, player: async () => '0.0.2', book: () => book })
    await choose(round(), 'UP', () => {})
    expect(payEntry).toHaveBeenCalledTimes(1)
  })

  it('tells the tapping account a payment is already in progress instead of doing nothing', async () => {
    let finish: () => void = () => {}
    const payEntry = vi.fn(
      () =>
        new Promise<PickResponse>((resolve) => {
          finish = () => resolve({ pick: { id: 'p', player: '0.0.1', choice: 'UP', paymentTx: 'tx' } })
        }),
    )
    const choose = createPicker({ payEntry, player: async () => '0.0.1', owner: () => '0.0.2' })
    const first = choose(round(), 'UP', () => {})
    const { seen, owners, report } = recorder()
    await choose(round(), 'DOWN', report)
    expect(payEntry).toHaveBeenCalledTimes(1)
    expect(owners).toEqual(['0.0.2'])
    expect(seen).toEqual([{ status: 'failed', message: 'A payment is already in progress. Wait for it to finish.' }])
    finish()
    await first
  })

  it('shows the calm already-picked lock for a refusal before payment, without paying again', async () => {
    const payEntry = vi.fn(async (): Promise<PickResponse> => {
      throw apiError(409, 'ALREADY_PICKED', 'You already picked this round.', 'Wait for the next round.')
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual({ status: 'failed', message: 'You already picked this round. Nothing was charged.', locked: true })
  })

  it('shows the in-progress refusal with the API message and hint, unpaid and unlocked, never as already picked', async () => {
    const message = 'A pick for this account is already being processed.'
    const hint = 'No payment was taken. Wait a few seconds, then check My picks before trying again.'
    const payEntry = vi.fn(async (): Promise<PickResponse> => {
      throw apiError(409, 'PICK_IN_PROGRESS', message, hint)
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen).toEqual([{ status: 'sending' }, { status: 'failed', message, hint }])
    expect(seen.some((p) => p.locked || p.paid)).toBe(false)
    expect(seen.some((p) => p.message?.includes('Nothing was charged'))).toBe(false)
  })

  it('clears the sending lock on the null owner when the in-progress refusal comes back, so the buttons open again', async () => {
    const message = 'A pick for this account is already being processed.'
    const hint = 'No payment was taken. Wait a few seconds, then check My picks before trying again.'
    let book: PickBook = {}
    const payEntry = vi.fn(async (): Promise<PickResponse> => {
      throw apiError(409, 'PICK_IN_PROGRESS', message, hint)
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1', book: () => book })
    await choose(round(), 'UP', (owner, view) => {
      book = recordPick(book, ROUND_ID, owner, view)
    })
    expect(pickView(book, round(), '0.0.1')).toMatchObject({ status: 'failed', message, hint })
    expect(lockedPicks(book, ROUND_ID)).toEqual({})
  })

  it('keeps the paid message for an ALREADY_PICKED after the payment settled', async () => {
    const hint = 'The payment settled, so a refund is requested. Do not retry.'
    const payEntry = vi.fn(async (_id: string, _body: unknown, onState: (s: PayState) => void): Promise<PickResponse> => {
      onState({ step: 'settling', message: null })
      onState({ step: 'failed', message: `You already picked this round. ${hint}` })
      throw apiError(409, 'ALREADY_PICKED', 'You already picked this round.', hint)
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual({ status: 'failed', message: `You already picked this round. ${hint}`, paid: true })
    expect(seen.some((p) => p.message?.includes('Nothing was charged'))).toBe(false)
  })

  it('reports a busy refusal as transient so it is never stored', async () => {
    let finish: () => void = () => {}
    const payEntry = vi.fn(
      () =>
        new Promise<PickResponse>((resolve) => {
          finish = () => resolve({ pick: { id: 'p', player: '0.0.1', choice: 'UP', paymentTx: 'tx' } })
        }),
    )
    const choose = createPicker({ payEntry, player: async () => '0.0.1', owner: () => '0.0.2' })
    const first = choose(round(), 'UP', () => {})
    const transient: boolean[] = []
    await choose(round(), 'DOWN', (_o, _v, t) => transient.push(t === true))
    expect(transient).toEqual([true])
    finish()
    await first
  })

  it('keeps the generic failure for an error that is not ALREADY_PICKED', async () => {
    const payEntry = vi.fn(async (): Promise<PickResponse> => {
      throw apiError(500, 'INTERNAL', 'Broke.', 'Try again.')
    })
    const choose = createPicker({ payEntry, player: async () => '0.0.1' })
    const { seen, report } = recorder()
    await choose(round(), 'UP', report)
    expect(seen.at(-1)).toEqual({ status: 'failed', message: 'Could not send your pick.', hint: 'Try again.', paid: false })
  })
})
