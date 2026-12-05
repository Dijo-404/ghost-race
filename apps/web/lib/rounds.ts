import { env } from './env'
import { ApiError } from './api'
import type { Direction, HcsRef, RoundState } from './api.types'
import { mockRound } from './mock'

export type RoundSummary = {
  id: string
  state: RoundState
  opensAt: string
  closesAt: string
  commit: HcsRef | null
  ghostDir: Direction | null
  result:
    | { status: 'ok'; moveBps: number; flat: boolean; ghostCorrect: boolean }
    | { status: 'void'; moveBps: null; flat: null; ghostCorrect: null }
    | null
  resultRef: HcsRef | null
}

const DEFAULT_LIMIT = 12
const ROUND_STATES: RoundState[] = ['sealed', 'entry', 'racing', 'closed', 'revealed', 'void']
const DIRECTIONS: Direction[] = ['UP', 'DOWN', 'FLAT']
const MOCK_ROUND_IDS = [
  'r-2026-12-05T11:00Z',
  'r-2026-12-05T10:55Z',
  'r-2026-12-05T10:50Z',
  'r-2026-12-05T10:45Z',
  'r-2026-12-05T10:40Z',
  'r-2026-12-05T10:35Z',
  'r-2026-12-05T10:30Z',
  'r-2026-12-05T10:25Z',
  'r-2026-12-05T10:20Z',
  'r-2026-12-05T10:15Z',
]

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

function isHcsRef(v: unknown): boolean {
  return v === null || (isObject(v) && typeof v.topicId === 'string' && typeof v.url === 'string')
}

function isResult(v: unknown): boolean {
  if (v === null) return true
  if (!isObject(v)) return false
  if (v.status === 'ok') return typeof v.moveBps === 'number' && typeof v.flat === 'boolean' && typeof v.ghostCorrect === 'boolean'
  return v.status === 'void'
}

function isRoundSummary(v: unknown): v is RoundSummary {
  if (!isObject(v)) return false
  return (
    typeof v.id === 'string' &&
    ROUND_STATES.includes(v.state as RoundState) &&
    typeof v.opensAt === 'string' &&
    typeof v.closesAt === 'string' &&
    isHcsRef(v.commit) &&
    (v.ghostDir === null || DIRECTIONS.includes(v.ghostDir as Direction)) &&
    isResult(v.result) &&
    isHcsRef(v.resultRef)
  )
}

function mockRounds(limit: number): RoundSummary[] {
  return MOCK_ROUND_IDS.flatMap((id): RoundSummary[] => {
    const round = mockRound(id)
    if (!round) return []
    const { result } = round
    return [
      {
        id: round.id,
        state: round.state,
        opensAt: round.opensAt,
        closesAt: round.closesAt,
        commit: round.commit,
        ghostDir: result?.status === 'ok' ? result.ghostDir : null,
        result:
          result === null
            ? null
            : result.status === 'ok'
              ? { status: 'ok', moveBps: result.moveBps, flat: result.flat, ghostCorrect: result.ghostCorrect }
              : { status: 'void', moveBps: null, flat: null, ghostCorrect: null },
        resultRef: result?.ref ?? null,
      },
    ]
  }).slice(0, limit)
}

export async function getRecentRounds(limit = DEFAULT_LIMIT): Promise<RoundSummary[]> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockRounds(limit)

  let res: Response
  try {
    res = await fetch(`${env.apiUrl}/api/rounds?limit=${limit}`)
  } catch {
    throw new ApiError({
      status: 0,
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Could not reach the API.',
      hint: 'The API is unreachable. Try again in a few seconds.',
      body: null,
    })
  }
  if (!res.ok) {
    throw new ApiError({
      status: res.status,
      code: 'UNKNOWN',
      message: `The API returned HTTP ${res.status}.`,
      hint: 'Try again. If it keeps failing, report the HTTP status.',
      body: null,
    })
  }
  const body: unknown = await res.json().catch(() => null)
  if (!Array.isArray(body) || !body.every(isRoundSummary)) {
    throw new ApiError({
      status: res.status,
      code: 'UNKNOWN',
      message: 'The API sent rounds in an unexpected shape.',
      hint: 'Try again. If it keeps failing, report it with the URL you called.',
      body,
    })
  }
  return body
}
