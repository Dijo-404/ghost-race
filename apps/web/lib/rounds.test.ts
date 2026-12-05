import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { env } from './env'
import { getRecentRounds, type RoundSummary } from './rounds'

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const REF = { topicId: '0.0.1002', sequence: 1057, consensusTimestamp: '1764929200.000000000', url: 'https://hashscan.io/testnet/topic/0.0.1002?s=1057' }

const SCORED: RoundSummary = {
  id: 'r-2026-12-05T10:05Z',
  state: 'revealed',
  opensAt: '2026-12-05T10:05:00Z',
  closesAt: '2026-12-05T10:10:00Z',
  commit: null,
  ghostDir: 'DOWN',
  result: { status: 'ok', moveBps: -12, flat: false, ghostCorrect: true },
  resultRef: REF,
}

let fetchMock: ReturnType<typeof vi.fn>

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_USE_MOCK', '')
  fetchMock = vi.fn(async () => json([SCORED]))
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('getRecentRounds', () => {
  it('calls GET /api/rounds with the default limit of 12 and returns the list', async () => {
    const rounds = await getRecentRounds()
    expect(fetchMock).toHaveBeenCalledWith(`${env.apiUrl}/api/rounds?limit=12`)
    expect(rounds).toEqual([SCORED])
  })

  it('passes a custom limit through', async () => {
    await getRecentRounds(5)
    expect(fetchMock).toHaveBeenCalledWith(`${env.apiUrl}/api/rounds?limit=5`)
  })

  it('returns an empty list when the API has no rounds', async () => {
    fetchMock.mockResolvedValueOnce(json([]))
    expect(await getRecentRounds()).toEqual([])
  })

  it('accepts an unscored round with null result and refs', async () => {
    const unscored = { ...SCORED, state: 'closed', ghostDir: null, result: null, resultRef: null }
    fetchMock.mockResolvedValueOnce(json([unscored]))
    expect(await getRecentRounds()).toEqual([unscored])
  })

  it('throws UPSTREAM_UNAVAILABLE when the API cannot be reached', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    const err = await getRecentRounds().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 0, code: 'UPSTREAM_UNAVAILABLE' })
  })

  it('throws ApiError with the HTTP status when the API fails', async () => {
    fetchMock.mockResolvedValueOnce(json({ error: { code: 'INTERNAL', message: 'x', hint: 'y' } }, 500))
    const err = await getRecentRounds().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ status: 500, code: 'UNKNOWN' })
  })

  it('rejects a response that is not JSON', async () => {
    fetchMock.mockResolvedValueOnce(new Response('<html>', { status: 200 }))
    await expect(getRecentRounds()).rejects.toBeInstanceOf(ApiError)
  })

  it.each([
    ['an object instead of a list', { rounds: [SCORED] }],
    ['a row without an id', [{ ...SCORED, id: undefined }]],
    ['an unknown state', [{ ...SCORED, state: 'paused' }]],
    ['an unknown ghostDir', [{ ...SCORED, ghostDir: 'SIDEWAYS' }]],
    ['a result with an unknown status', [{ ...SCORED, result: { status: 'maybe' } }]],
    ['a missing resultRef', [{ ...SCORED, resultRef: undefined }]],
  ])('rejects %s', async (_label, body) => {
    fetchMock.mockResolvedValueOnce(json(body))
    const err = await getRecentRounds().catch((e: unknown) => e)
    expect(err).toBeInstanceOf(ApiError)
    expect(err).toMatchObject({ code: 'UNKNOWN', message: 'The API sent rounds in an unexpected shape.' })
  })
})

describe('getRecentRounds in mock mode', () => {
  beforeEach(() => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
  })

  it('serves newest-first mock rounds without calling the API', async () => {
    const rounds = await getRecentRounds()
    expect(fetchMock).not.toHaveBeenCalled()
    expect(rounds).toHaveLength(10)
    expect(rounds[0]).toMatchObject({ id: 'r-2026-12-05T11:00Z', state: 'sealed', result: null, ghostDir: null })
  })

  it('maps a scored mock round to its summary', async () => {
    const rounds = await getRecentRounds()
    const win = rounds.find((r) => r.id === 'r-2026-12-05T10:40Z')
    expect(win).toMatchObject({
      state: 'revealed',
      ghostDir: 'DOWN',
      result: { status: 'ok', moveBps: 20, flat: false, ghostCorrect: false },
      resultRef: { topicId: '0.0.7002', sequence: 1047 },
    })
  })

  it('maps a void mock round with null move fields', async () => {
    const rounds = await getRecentRounds()
    expect(rounds.find((r) => r.id === 'r-2026-12-05T10:15Z')).toMatchObject({
      state: 'void',
      ghostDir: null,
      result: { status: 'void', moveBps: null, flat: null, ghostCorrect: null },
    })
  })

  it('honours the limit', async () => {
    expect(await getRecentRounds(3)).toHaveLength(3)
  })
})
