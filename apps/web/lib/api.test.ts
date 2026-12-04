import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ErrorCode, Round } from './api.types'
import {
  ApiError,
  PAYMENT_HEADER,
  createFortune,
  getCurrentRound,
  getFortune,
  getGhostStats,
  getHealth,
  getLedger,
  getPrices,
  getRound,
  pickRound,
} from './api'
import { env } from './env'
import { hashscanTopic, hashscanTx, sepoliaTx, ensApp } from './links'
import { mockCurrentRound, mockFortune, mockGhostStats, mockLedger, mockPrices, mockRound } from './mock'

const ROUND_ID = 'r-2026-12-05T10:40Z'
const ENTRY_ID = 'r-2026-12-05T10:55Z'
const FORTUNE_ID = 'f-1a2b3c4d'
const ALL_CODES: ErrorCode[] = [
  'ENTRY_CLOSED',
  'ROUND_NOT_FOUND',
  'FORTUNE_NOT_FOUND',
  'INVALID_CHOICE',
  'INVALID_PLAYER',
  'ALREADY_PICKED',
  'INVALID_HORIZON',
  'PAYMENT_REPLAYED',
  'PAYMENT_NOT_SETTLED',
  'GHOST_PAUSED',
  'UPSTREAM_UNAVAILABLE',
  'NOT_FOUND',
  'INTERNAL',
]
const REVEALED_IDS = [
  'r-2026-12-05T10:40Z',
  'r-2026-12-05T10:35Z',
  'r-2026-12-05T10:30Z',
  'r-2026-12-05T10:25Z',
  'r-2026-12-05T10:20Z',
]

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_USE_MOCK', '')
  fetchMock = vi.fn(async () => json({}))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('routes', () => {
  it.each([
    ['getHealth', () => getHealth(), 'GET', '/api/health'],
    ['getCurrentRound', () => getCurrentRound(), 'GET', '/api/rounds/current'],
    ['getRound', () => getRound(ROUND_ID), 'GET', `/api/rounds/${encodeURIComponent(ROUND_ID)}`],
    [
      'pickRound',
      () => pickRound(ROUND_ID, { choice: 'UP', player: '0.0.123456' }),
      'POST',
      `/api/rounds/${encodeURIComponent(ROUND_ID)}/pick`,
    ],
    ['createFortune', () => createFortune(), 'POST', '/api/fortunes'],
    ['getFortune', () => getFortune(FORTUNE_ID), 'GET', `/api/fortunes/${FORTUNE_ID}`],
    ['getGhostStats', () => getGhostStats(), 'GET', '/api/ghost/stats'],
    ['getLedger', () => getLedger(), 'GET', '/api/ledger'],
    ['getPrices default', () => getPrices(), 'GET', '/api/prices?minutes=60'],
    ['getPrices(5)', () => getPrices(5), 'GET', '/api/prices?minutes=5'],
  ])('%s calls %s %s on env.apiUrl', async (_name, call, method, path) => {
    await call()

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchMock).toHaveBeenCalledWith(`${env.apiUrl}${path}`, expect.objectContaining({ method }))
  })

  it('sends the payment header only when one is given', async () => {
    await pickRound(ROUND_ID, { choice: 'DOWN', player: '0.0.123456' }, 'proof')
    await createFortune(undefined, 'proof')
    await createFortune()

    const headerOf = (i: number) => (fetchMock.mock.calls[i]?.[1]?.headers as Record<string, string>)
    expect(PAYMENT_HEADER).toBe('PAYMENT-SIGNATURE')
    expect(headerOf(0)[PAYMENT_HEADER]).toBe('proof')
    expect(headerOf(1)[PAYMENT_HEADER]).toBe('proof')
    expect(headerOf(2)[PAYMENT_HEADER]).toBeUndefined()
  })

  it('sends the pick body as JSON', async () => {
    await pickRound(ROUND_ID, { choice: 'UP', player: '0.0.123456' })

    expect(JSON.parse(fetchMock.mock.calls[0]?.[1]?.body as string)).toEqual({
      choice: 'UP',
      player: '0.0.123456',
    })
  })
})

describe('errors', () => {
  it.each(ALL_CODES)('maps a %s body to ApiError with its code, message and hint', async (code) => {
    fetchMock.mockResolvedValueOnce(json({ error: { code, message: `m ${code}`, hint: `h ${code}` } }, 409))

    const err = await getHealth().catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 409, code, message: `m ${code}`, hint: `h ${code}` })
  })

  it('maps an unrecognised code to UNKNOWN and keeps its message and hint', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'SOMETHING_NEW', message: 'm', hint: 'h' } }, 400))

    await expect(getHealth()).rejects.toMatchObject({ status: 400, code: 'UNKNOWN', message: 'm', hint: 'h' })
  })

  it('maps a non-JSON 500 to UNKNOWN with a hint', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>boom</html>', { status: 500 }))

    const err = await getRound(ROUND_ID).catch((e: unknown) => e)

    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 500, code: 'UNKNOWN', body: '<html>boom</html>' })
    expect((err as ApiError).hint).toMatch(/\S/)
  })

  it('maps a network failure to UPSTREAM_UNAVAILABLE with status 0', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))

    await expect(getLedger()).rejects.toMatchObject({
      status: 0,
      code: 'UPSTREAM_UNAVAILABLE',
      hint: 'The API is unreachable. Try again in a few seconds.',
    })
  })

  it('keeps the raw body of a 402 so the caller can pay', async () => {
    const x402 = {
      x402Version: 1,
      error: 'payment required',
      accepts: [{ scheme: 'exact', network: 'placeholder', asset: 'HBAR', maxAmountRequired: '50000000' }],
    }
    fetchMock.mockResolvedValueOnce(json(x402, 402))

    await expect(pickRound(ROUND_ID, { choice: 'UP', player: '0.0.123456' })).rejects.toMatchObject({
      status: 402,
      code: 'UNKNOWN',
      body: x402,
    })
  })
})

describe('links', () => {
  it('converts a Hedera transaction ID to a HashScan path', () => {
    expect(hashscanTx('0.0.1234@1764929110.123456789')).toBe(
      'https://hashscan.io/testnet/transaction/0.0.1234-1764929110-123456789',
    )
  })

  it('rejects a value that is not a Hedera transaction ID', () => {
    expect(() => hashscanTx('0x' + 'ab'.repeat(32))).toThrow(/Not a Hedera transaction ID/)
  })

  it('builds the topic, Sepolia and ENS links', () => {
    expect(hashscanTopic('0.0.7001')).toBe('https://hashscan.io/testnet/topic/0.0.7001')
    expect(sepoliaTx('0xabc')).toBe('https://sepolia.etherscan.io/tx/0xabc')
    expect(ensApp('moth.example.eth')).toBe('https://app.ens.domains/moth.example.eth')
  })
})

describe('mock mode', () => {
  it('resolves every function without a network call', async () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')

    await getHealth()
    await getCurrentRound()
    await getRound(ROUND_ID)
    await pickRound(ENTRY_ID, { choice: 'UP', player: '0.0.123456' }, 'proof')
    await createFortune(undefined, 'proof')
    await getFortune(FORTUNE_ID)
    await getGhostStats()
    await getLedger()
    await getPrices()

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('serves the round state named in NEXT_PUBLIC_MOCK_ROUND_STATE', async () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
    vi.stubEnv('NEXT_PUBLIC_MOCK_ROUND_STATE', 'racing')

    await expect(getCurrentRound()).resolves.toMatchObject({ state: 'racing' })
  })

  it('defaults the mock round state to entry', async () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
    vi.stubEnv('NEXT_PUBLIC_MOCK_ROUND_STATE', '')

    await expect(getCurrentRound()).resolves.toMatchObject({ state: 'entry' })
  })

  it('rejects an unknown mock round state', () => {
    vi.stubEnv('NEXT_PUBLIC_MOCK_ROUND_STATE', 'bogus')

    expect(() => mockCurrentRound()).toThrow(/NEXT_PUBLIC_MOCK_ROUND_STATE=bogus/)
  })

  it('covers every round state and the race outcomes in fixtures', () => {
    const states = (['sealed', 'entry', 'racing', 'closed', 'revealed', 'void'] as const).map(
      (s) => mockCurrentRound(s).state,
    )
    const rounds = REVEALED_IDS.map((id) => mockRound(id) as Round)
    const outcomes = new Set(rounds.flatMap((r) => r.picks.map((p) => p.outcome)))
    const voidRound = mockRound('r-2026-12-05T10:15Z')

    expect(new Set(states).size).toBe(6)
    expect(outcomes).toEqual(new Set(['player_beats_ghost', 'ghost_wins', 'tie', 'both_lose', 'late']))
    expect(rounds.some((r) => r.swap?.tx === null)).toBe(true)
    expect(voidRound?.result).toMatchObject({ status: 'void' })
    expect(voidRound?.picks.length).toBeGreaterThan(0)
    expect(voidRound?.picks.every((p) => p.outcome === 'void' && p.refundTx !== null)).toBe(true)
  })

  it('keeps swaps honest: a FLAT plan is not planned, executed swaps have distinct hashes', () => {
    const rounds = REVEALED_IDS.map((id) => mockRound(id) as Round)
    const flat = rounds.find((r) => r.reveal?.plan.dir === 'FLAT')
    const hashes = rounds.flatMap((r) => (r.swap?.tx ? [r.swap.tx] : []))

    expect(flat?.swap).toEqual({ tx: null, error: 'not_planned' })
    expect(new Set(hashes).size).toBe(hashes.length)
  })

  it('leaves ref null on picks with no HCS message (pending or late)', () => {
    const pending = mockRound(ENTRY_ID)?.picks[0]
    const late = mockRound('r-2026-12-05T10:25Z')?.picks.find((p) => p.outcome === 'late')

    expect(pending?.ref).toBeNull()
    expect(late?.ref).toBeNull()
  })

  it.each(['sealed', 'entry', 'racing', 'closed', 'revealed', 'void'] as const)(
    'places the %s server time inside that state window',
    (state) => {
      const cur = mockCurrentRound(state)
      const now = Date.parse(cur.serverTime)
      const opens = Date.parse(cur.opensAt)
      const entryClosed = Date.parse(cur.entryClosesAt)
      const closes = Date.parse(cur.closesAt)
      const window: Record<typeof state, [number, number]> = {
        sealed: [-Infinity, opens],
        entry: [opens, entryClosed],
        racing: [entryClosed, closes],
        closed: [closes, Infinity],
        revealed: [closes, Infinity],
        void: [closes, Infinity],
      }
      const [lo, hi] = window[state]

      expect(now >= lo && now < hi).toBe(true)
    },
  )

  it('stamps the mock entry pick inside the entry window and before server time', () => {
    const cur = mockCurrentRound('entry')
    const pick = mockRound(cur.id)?.picks[0]
    const at = Number(pick?.paymentTx.split('@')[1]?.split('.')[0]) * 1000

    expect(at).toBeGreaterThanOrEqual(Date.parse(cur.opensAt))
    expect(at).toBeLessThan(Date.parse(cur.entryClosesAt))
    expect(at).toBeLessThanOrEqual(Date.parse(cur.serverTime))
  })

  it('samples prices every 15 seconds, ending at the mock server time', () => {
    const { samples } = mockPrices(60)
    const times = samples.map((s) => Date.parse(s.ts))
    const gaps = new Set(times.slice(1).map((t, i) => t - (times[i] ?? 0)))

    expect(samples).toHaveLength(240)
    expect(gaps).toEqual(new Set([15_000]))
    expect(samples.at(-1)?.ts).toBe(mockCurrentRound().serverTime)
  })

  it('covers the fortune states and the ledger rows the spec names', () => {
    const fortunes = ['f-1a2b3c4d', 'f-2b3c4d5e', 'f-3c4d5e6f', 'f-4d5e6f70'].map((id) => mockFortune(id))
    const ledger = mockLedger()

    expect(fortunes.map((f) => f?.state)).toEqual(['sealed', 'revealed', 'revealed', 'void'])
    expect(fortunes.map((f) => f?.outcome?.hit)).toEqual([undefined, true, false, undefined])
    expect(ledger.entries.some((e) => e.isTeam)).toBe(true)
    expect(ledger.entries.filter((e) => e.unit === 'wei')).toHaveLength(1)
  })

  it('answers a mock pick or fortune with no payment header with a 402 x402 body', async () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')

    const pickErr = await pickRound(ENTRY_ID, { choice: 'UP', player: '0.0.123456' }).catch((e: unknown) => e)
    const fortuneErr = await createFortune().catch((e: unknown) => e)

    expect(pickErr).toMatchObject({ status: 402, code: 'UNKNOWN' })
    expect((pickErr as ApiError).body).toMatchObject({
      x402Version: 2,
      resource: { url: `${env.apiUrl}/api/rounds/${encodeURIComponent(ENTRY_ID)}/pick` },
      accepts: [
        {
          scheme: 'exact',
          network: 'hedera:testnet',
          asset: '0.0.0',
          payTo: '0.0.7000',
          amount: '50000000',
          extra: { feePayer: '0.0.7162784' },
        },
      ],
    })
    expect((fortuneErr as ApiError).body).toMatchObject({
      x402Version: 2,
      resource: { url: `${env.apiUrl}/api/fortunes` },
      accepts: [{ amount: '25000000', extra: { feePayer: '0.0.7162784' } }],
    })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('answers unknown mock IDs with the matching error code', async () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')

    await expect(getRound('r-2000-01-01T00:00Z')).rejects.toMatchObject({ status: 404, code: 'ROUND_NOT_FOUND' })
    await expect(getFortune('f-00000000')).rejects.toMatchObject({ status: 404, code: 'FORTUNE_NOT_FOUND' })
  })

  it('keeps ledger totals equal to their entries', () => {
    const { entries, totals } = mockLedger()
    const sum = (list: typeof entries) => list.reduce((acc, e) => acc + BigInt(e.amountTinybar), 0n)
    const counted = entries.filter((e) => !e.isTeam && e.unit === 'tinybar')
    const revenue = sum(counted.filter((e) => e.kind === 'revenue'))
    const cost = sum(counted.filter((e) => e.kind === 'cost'))
    const wei = sum(entries.filter((e) => !e.isTeam && e.unit === 'wei'))
    const payers = new Set(counted.filter((e) => e.kind === 'revenue').map((e) => e.counterparty))

    expect(totals).toEqual({
      revenueTinybar: revenue.toString(),
      costTinybar: cost.toString(),
      netTinybar: (revenue - cost).toString(),
      gasCostWei: wei.toString(),
      distinctOutsidePayers: payers.size,
    })
  })

  it('keeps the ghost record consistent with its rounds', () => {
    const stats = mockGhostStats()
    const briers = REVEALED_IDS.map((id) => mockRound(id)?.result).flatMap((r) =>
      r?.status === 'ok' ? [r.brier] : [],
    )
    const mean = briers.reduce((a, b) => a + b, 0) / briers.length

    expect(stats.record.n).toBe(stats.record.w + stats.record.l + stats.record.t)
    expect(stats.record.brier).toBe(Number(mean.toFixed(3)))
  })
})

describe('revealed mock rounds follow the scoring rules', () => {
  it.each(REVEALED_IDS)('%s', (id) => {
    const round = mockRound(id) as Round
    const result = round.result
    if (!result || result.status !== 'ok' || !round.openQuote || !round.closeQuote || !round.reveal) {
      throw new Error(`${id} is not a scored round`)
    }
    const move = moveBps(round.openQuote.price, round.closeQuote.price)
    const flat = Math.abs(move) <= 3
    const dir = round.reveal.plan.dir
    const ghostCorrect = dir === 'FLAT' ? flat : !flat && Math.sign(move) === (dir === 'UP' ? 1 : -1)
    const outcomeUp = move > 3 ? 1 : 0

    expect(result.moveBps).toBe(move)
    expect(result.flat).toBe(flat)
    expect(result.ghostDir).toBe(dir)
    expect(result.ghostCorrect).toBe(ghostCorrect)
    expect(result.brier).toBeCloseTo(round1Brier(round.reveal.plan.pUp, outcomeUp), 4)

    for (const pick of round.picks) {
      if (pick.outcome === 'late') continue
      const playerCorrect = !flat && Math.sign(move) === (pick.choice === 'UP' ? 1 : -1)
      const expected = playerCorrect
        ? ghostCorrect
          ? 'tie'
          : 'player_beats_ghost'
        : ghostCorrect
          ? 'ghost_wins'
          : 'both_lose'
      expect(pick.outcome).toBe(expected)
      expect(pick.refundTx !== null).toBe(expected === 'player_beats_ghost')
    }
  })
})

// Exact decimal move in bps, rounded half away from zero, with no floating point.
function moveBps(open: string, close: string): number {
  const parse = (s: string) => {
    const [whole = '0', frac = ''] = s.split('.')
    return { n: BigInt(whole + frac), scale: frac.length }
  }
  const a = parse(open)
  const b = parse(close)
  const scale = Math.max(a.scale, b.scale)
  const o = a.n * 10n ** BigInt(scale - a.scale)
  const c = b.n * 10n ** BigInt(scale - b.scale)
  const num = (c - o) * 10000n
  let q = num / o
  const r = num % o
  if ((r < 0n ? -r : r) * 2n >= o) q += num < 0n ? -1n : 1n
  return Number(q)
}

function round1Brier(pUp: number, outcomeUp: number): number {
  return (pUp - outcomeUp) ** 2
}
