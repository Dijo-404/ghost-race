import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import { getPlayerPicks } from './picks'

const ACCOUNT = '0.0.5'

const BODY = {
  account: ACCOUNT,
  picks: [
    {
      roundId: 'r-2026-12-05T10:05Z',
      choice: 'UP',
      outcome: 'player_beats_ghost',
      paymentTx: '0.0.5@1764929110.000000000',
      refundTx: null,
      paidAt: '2026-12-05T10:05:12Z',
      ref: null,
    },
  ],
  totals: { picks: 1, wins: 1, losses: 0, refundedTinybar: '0', paidTinybar: '50000000' },
}

const fetchMock = vi.fn<typeof fetch>()
const realMock = process.env.NEXT_PUBLIC_USE_MOCK

beforeEach(() => {
  delete process.env.NEXT_PUBLIC_USE_MOCK
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  if (realMock === undefined) delete process.env.NEXT_PUBLIC_USE_MOCK
  else process.env.NEXT_PUBLIC_USE_MOCK = realMock
})

function reply(status: number, body: unknown): void {
  fetchMock.mockResolvedValueOnce(new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }))
}

async function failureOf(promise: Promise<unknown>): Promise<ApiError> {
  try {
    await promise
  } catch (err) {
    if (err instanceof ApiError) return err
    throw err
  }
  throw new Error('expected the call to fail')
}

describe('getPlayerPicks', () => {
  it('calls the players route for the account and returns the body', async () => {
    reply(200, BODY)
    const data = await getPlayerPicks(ACCOUNT)
    expect(data).toEqual(BODY)
    expect(fetchMock).toHaveBeenCalledWith(expect.stringContaining('/api/players/0.0.5'))
  })

  it.each(['0.0.abc', '0.0.12345678901', '0.1.5', 'alice', '0.0.'])('refuses %j without calling the API', async (bad) => {
    const err = await failureOf(getPlayerPicks(bad))
    expect(err.status).toBe(400)
    expect(err.code).toBe('INVALID_PLAYER')
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('passes the API error code, message and hint through', async () => {
    reply(400, { error: { code: 'INVALID_PLAYER', message: 'Bad account.', hint: 'Use 0.0.N.' } })
    const err = await failureOf(getPlayerPicks(ACCOUNT))
    expect(err).toMatchObject({ status: 400, code: 'INVALID_PLAYER', message: 'Bad account.', hint: 'Use 0.0.N.' })
  })

  it('marks an unknown error code as UNKNOWN', async () => {
    reply(500, { error: { code: 'SOMETHING_NEW', message: 'Boom.', hint: 'Retry.' } })
    const err = await failureOf(getPlayerPicks(ACCOUNT))
    expect(err).toMatchObject({ status: 500, code: 'UNKNOWN' })
  })

  it('reports a non-JSON error body with the HTTP status', async () => {
    reply(502, '<html>bad gateway</html>')
    const err = await failureOf(getPlayerPicks(ACCOUNT))
    expect(err.status).toBe(502)
    expect(err.message).toBe('The API returned HTTP 502.')
  })

  it('reports an unreachable API as UPSTREAM_UNAVAILABLE', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    const err = await failureOf(getPlayerPicks(ACCOUNT))
    expect(err).toMatchObject({ status: 0, code: 'UPSTREAM_UNAVAILABLE' })
  })

  it('refuses a body for another account or with the wrong shape', async () => {
    reply(200, { ...BODY, account: '0.0.9' })
    expect((await failureOf(getPlayerPicks(ACCOUNT))).message).toBe('The API sent picks this page cannot show.')

    reply(200, { account: ACCOUNT, picks: 'none', totals: BODY.totals })
    expect((await failureOf(getPlayerPicks(ACCOUNT))).code).toBe('UNKNOWN')

    reply(200, 'not json')
    expect((await failureOf(getPlayerPicks(ACCOUNT))).message).toBe('The API sent picks this page cannot show.')
  })

  it('returns the mock fixture in mock mode without calling the API', async () => {
    process.env.NEXT_PUBLIC_USE_MOCK = 'true'
    const data = await getPlayerPicks(ACCOUNT)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(data.account).toBe(ACCOUNT)
    expect(data.totals.picks).toBe(data.picks.length)
  })
})
