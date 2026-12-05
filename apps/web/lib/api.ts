import { env } from './env'
import type {
  CurrentRound,
  ErrorCode,
  Fortune,
  FortuneCreated,
  FortuneRequest,
  GhostStats,
  Health,
  Ledger,
  PickRequest,
  PickResponse,
  Prices,
  Round,
} from './api.types'
import {
  ENTRY_FEE,
  FORTUNE_FEE,
  mockCurrentRound,
  mockFortune,
  mockFortuneCreated,
  mockGhostStats,
  mockHealth,
  mockLedger,
  mockPrices,
  mockRound,
} from './mock'

const MOCK_PAYEE = '0.0.7000'
const MOCK_FEE_PAYER = '0.0.7162784'

export const PAYMENT_HEADER = 'PAYMENT-SIGNATURE'

const PAYMENT_HINT = 'Payment is required. Settle the entry fee payment and retry.'

const KNOWN_CODES: Record<ErrorCode, true> = {
  ENTRY_CLOSED: true,
  ROUND_NOT_FOUND: true,
  FORTUNE_NOT_FOUND: true,
  INVALID_CHOICE: true,
  INVALID_PLAYER: true,
  ALREADY_PICKED: true,
  PICK_IN_PROGRESS: true,
  INVALID_HORIZON: true,
  PAYMENT_REPLAYED: true,
  PAYMENT_NOT_SETTLED: true,
  GHOST_PAUSED: true,
  UPSTREAM_UNAVAILABLE: true,
  NOT_FOUND: true,
  INTERNAL: true,
}

const UNREACHABLE_HINT = 'The API is unreachable. Try again in a few seconds.'

export class ApiError extends Error {
  readonly status: number
  readonly code: ErrorCode | 'UNKNOWN'
  readonly hint: string
  readonly body: unknown

  constructor(init: {
    status: number
    code: ErrorCode | 'UNKNOWN'
    message: string
    hint: string
    body: unknown
  }) {
    super(init.message)
    this.name = 'ApiError'
    this.status = init.status
    this.code = init.code
    this.hint = init.hint
    this.body = init.body
  }
}

function isKnownCode(code: unknown): code is ErrorCode {
  return typeof code === 'string' && Object.hasOwn(KNOWN_CODES, code)
}

function toApiError(status: number, text: string): ApiError {
  let body: unknown = text
  try {
    body = JSON.parse(text)
  } catch {
    body = text
  }
  const err = body && typeof body === 'object' && 'error' in body ? body.error : undefined
  const fields = err && typeof err === 'object' ? err : {}
  const message = 'message' in fields && typeof fields.message === 'string' ? fields.message : `The API returned HTTP ${status}.`
  const hint =
    'hint' in fields && typeof fields.hint === 'string'
      ? fields.hint
      : status === 402
        ? PAYMENT_HINT
        : 'Try again. If it keeps failing, report the HTTP status.'
  const code = 'code' in fields && isKnownCode(fields.code) ? fields.code : 'UNKNOWN'
  return new ApiError({ status, code, message, hint, body })
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  let res: Response
  let text: string
  try {
    res = await fetch(`${env.apiUrl}/api${path}`, { method: 'GET', ...init })
    text = await res.text()
  } catch {
    throw new ApiError({
      status: 0,
      code: 'UPSTREAM_UNAVAILABLE',
      message: 'Could not reach the API.',
      hint: UNREACHABLE_HINT,
      body: null,
    })
  }
  if (!res.ok) throw toApiError(res.status, text)
  try {
    return JSON.parse(text) as T
  } catch {
    throw new ApiError({
      status: res.status,
      code: 'UNKNOWN',
      message: 'The API sent a response that is not JSON.',
      hint: 'Try again. If it keeps failing, report it with the URL you called.',
      body: text,
    })
  }
}

function postInit(body: unknown, paymentHeader?: string): RequestInit {
  return {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(paymentHeader ? { [PAYMENT_HEADER]: paymentHeader } : {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  }
}

export async function getHealth(): Promise<Health> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockHealth()
  return request<Health>('/health')
}

export async function getCurrentRound(): Promise<CurrentRound> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockCurrentRound()
  return request<CurrentRound>('/rounds/current')
}

export async function getRound(id: string): Promise<Round> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') {
    const round = mockRound(id)
    if (!round) throw mockMissing(404, 'ROUND_NOT_FOUND', `No mock round ${id}.`, 'Use a round ID from lib/mock.ts.')
    return round
  }
  return request<Round>(`/rounds/${encodeURIComponent(id)}`)
}

export async function pickRound(
  id: string,
  body: PickRequest,
  paymentHeader?: string,
): Promise<PickResponse> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') {
    const resource = `${env.apiUrl}/api/rounds/${encodeURIComponent(id)}/pick`
    if (!paymentHeader) throw mockPayment(resource, ENTRY_FEE)
    const round = mockRound(id)
    if (!round) throw mockMissing(404, 'ROUND_NOT_FOUND', `No mock round ${id}.`, 'Use a round ID from lib/mock.ts.')
    if (round.state !== 'entry') {
      throw mockMissing(409, 'ENTRY_CLOSED', `The entry window for ${id} is closed.`, 'Wait for the next round.')
    }
    return {
      pick: { id, player: body.player, choice: body.choice, paymentTx: '0.0.123456@1764929110.000000000' },
    }
  }
  return request<PickResponse>(
    `/rounds/${encodeURIComponent(id)}/pick`,
    postInit(body, paymentHeader),
  )
}

export async function createFortune(
  body?: FortuneRequest,
  paymentHeader?: string,
): Promise<FortuneCreated> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') {
    if (!paymentHeader) throw mockPayment(`${env.apiUrl}/api/fortunes`, FORTUNE_FEE)
    return mockFortuneCreated()
  }
  return request<FortuneCreated>('/fortunes', postInit(body, paymentHeader))
}

export async function getFortune(id: string): Promise<Fortune> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') {
    const fortune = mockFortune(id)
    if (!fortune) {
      throw mockMissing(404, 'FORTUNE_NOT_FOUND', `No mock fortune ${id}.`, 'Use a fortune ID from lib/mock.ts.')
    }
    return fortune
  }
  return request<Fortune>(`/fortunes/${encodeURIComponent(id)}`)
}

export async function getGhostStats(): Promise<GhostStats> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockGhostStats()
  return request<GhostStats>('/ghost/stats')
}

export async function getLedger(): Promise<Ledger> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockLedger()
  return request<Ledger>('/ledger')
}

export async function getPrices(minutes = 60): Promise<Prices> {
  if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') return mockPrices(minutes)
  return request<Prices>(`/prices?minutes=${minutes}`)
}

function mockMissing(status: number, code: ErrorCode, message: string, hint: string): ApiError {
  return new ApiError({ status, code, message, hint, body: { error: { code, message, hint } } })
}

function mockPayment(resource: string, amount: string): ApiError {
  return new ApiError({
    status: 402,
    code: 'UNKNOWN',
    message: 'The API returned HTTP 402.',
    hint: PAYMENT_HINT,
    body: {
      x402Version: 2,
      error: 'payment required',
      resource: { url: resource },
      accepts: [
        {
          scheme: 'exact',
          network: 'hedera:testnet',
          asset: '0.0.0',
          payTo: MOCK_PAYEE,
          amount,
          maxTimeoutSeconds: 60,
          extra: { feePayer: MOCK_FEE_PAYER },
        },
      ],
    },
  })
}
