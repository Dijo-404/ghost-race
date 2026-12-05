import { ApiError } from './api'
import type { Choice, ErrorCode, HcsRef } from './api.types'
import { env } from './env'
import { hashscanTopic } from './links'

export type PickOutcome = 'player_beats_ghost' | 'tie' | 'ghost_wins' | 'both_lose' | 'void' | 'late'

export type PlayerPick = {
  roundId: string
  choice: Choice
  outcome: PickOutcome | null
  paymentTx: string
  refundTx: string | null
  paidAt: string | null
  ref: HcsRef | null
}

export type PlayerPicks = {
  account: string
  picks: PlayerPick[]
  totals: {
    picks: number
    wins: number
    losses: number
    refundedTinybar: string
    paidTinybar: string
  }
}

export const ACCOUNT_ID = /^0\.0\.\d{1,10}$/

const ERROR_CODES: readonly string[] = [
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

export async function getPlayerPicks(account: string): Promise<PlayerPicks> {
  if (!ACCOUNT_ID.test(account)) {
    throw new ApiError({
      status: 400,
      code: 'INVALID_PLAYER',
      message: `${account} is not a Hedera account ID.`,
      hint: 'Connect a wallet whose account looks like 0.0.123456.',
      body: null,
    })
  }
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockPlayerPicks(account)

  let res: Response
  let text: string
  try {
    res = await fetch(`${env.apiUrl}/api/players/${account}`)
    text = await res.text()
  } catch {
    throw new ApiError({
      status: 0,
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Could not reach the API.',
      hint: 'The API is unreachable. Try again in a few seconds.',
      body: null,
    })
  }
  if (!res.ok) throw httpError(res.status, text)
  return parsePicks(text, account)
}

function httpError(status: number, text: string): ApiError {
  let error: { code?: unknown; message?: unknown; hint?: unknown } = {}
  try {
    const body = JSON.parse(text) as { error?: typeof error }
    error = body.error ?? {}
  } catch {
    error = {}
  }
  const code = typeof error.code === 'string' && ERROR_CODES.includes(error.code) ? (error.code as ErrorCode) : 'UNKNOWN'
  return new ApiError({
    status,
    code,
    message: typeof error.message === 'string' ? error.message : `The API returned HTTP ${status}.`,
    hint: typeof error.hint === 'string' ? error.hint : 'Try again. If it keeps failing, report the HTTP status.',
    body: text,
  })
}

function unreadable(text: string): ApiError {
  return new ApiError({
    status: 200,
    code: 'UNKNOWN',
    message: 'The API sent picks this page cannot show.',
    hint: 'Try again. If it keeps failing, report the URL you called.',
    body: text,
  })
}

function parsePicks(text: string, account: string): PlayerPicks {
  let body: Partial<PlayerPicks>
  try {
    body = JSON.parse(text) as Partial<PlayerPicks>
  } catch {
    throw unreadable(text)
  }
  const { totals } = body
  const valid =
    body.account === account &&
    Array.isArray(body.picks) &&
    body.picks.every((p) => typeof p?.roundId === 'string' && (p.choice === 'UP' || p.choice === 'DOWN')) &&
    typeof totals?.picks === 'number' &&
    typeof totals.wins === 'number' &&
    typeof totals.losses === 'number' &&
    typeof totals.refundedTinybar === 'string' &&
    typeof totals.paidTinybar === 'string'
  if (!valid) throw unreadable(text)
  return body as PlayerPicks
}

const ROUND = (minutes: number) => `r-2026-12-05T10:${String(minutes).padStart(2, '0')}Z`
const TOPIC = '0.0.7002'
const ref = (sequence: number): HcsRef => ({
  topicId: TOPIC,
  sequence,
  consensusTimestamp: `${1764929110 + sequence}.000000000`,
  url: `${hashscanTopic(TOPIC)}?s=${sequence}`,
})

// Fixture for mock mode: one pick per outcome, plus a refunded late entry and a pending one.
function mockPlayerPicks(account: string): PlayerPicks {
  const picks: PlayerPick[] = [
    {
      roundId: ROUND(40),
      choice: 'DOWN',
      outcome: null,
      paymentTx: `${account}@1764929110.000000000`,
      refundTx: null,
      paidAt: '2026-12-05T10:40:12Z',
      ref: null,
    },
    {
      roundId: ROUND(35),
      choice: 'UP',
      outcome: 'player_beats_ghost',
      paymentTx: `${account}@1764928900.000000000`,
      refundTx: '0.0.7000@1764928960.000000000',
      paidAt: '2026-12-05T10:35:01Z',
      ref: ref(41),
    },
    {
      roundId: ROUND(30),
      choice: 'UP',
      outcome: 'ghost_wins',
      paymentTx: `${account}@1764928600.000000000`,
      refundTx: null,
      paidAt: '2026-12-05T10:30:09Z',
      ref: ref(37),
    },
    {
      roundId: ROUND(25),
      choice: 'DOWN',
      outcome: 'late',
      paymentTx: `${account}@1764928300.000000000`,
      refundTx: '0.0.7000@1764928340.000000000',
      paidAt: '2026-12-05T10:25:02Z',
      ref: null,
    },
  ]
  return {
    account,
    picks,
    totals: { picks: picks.length, wins: 1, losses: 1, refundedTinybar: '100000000', paidTinybar: '200000000' },
  }
}
