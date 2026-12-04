import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api'
import { buildFortuneRequest } from './request'
import { buyError, buyFortune, type CreateFortune } from './buy'

const CREATED = {
  id: 'f-1a2b3c4d',
  commit: { topicId: '0.0.7001', sequence: 3001, consensusTimestamp: '1.000000000', url: 'https://example.test' },
  deadline: '2026-12-06T10:07:31Z',
  feeTinybar: '25000000',
}

function apiError(status: number, code: ApiError['code'], message = 'msg', hint = 'hint') {
  return new ApiError({ status, code, message, hint, body: null })
}

function failing(err: unknown): CreateFortune {
  return async () => {
    throw err
  }
}

describe('buyFortune', () => {
  it('returns the new id and sends the request and payment header', async () => {
    const calls: unknown[][] = []
    const create: CreateFortune = async (...args) => {
      calls.push(args)
      return CREATED
    }
    const result = await buyFortune(true, 'pay', create)
    expect(result).toEqual({ ok: true, id: 'f-1a2b3c4d' })
    expect(calls).toEqual([[buildFortuneRequest(true), 'pay']])
  })

  it('sends no body for the standard cookie', async () => {
    const calls: unknown[][] = []
    const create: CreateFortune = async (...args) => {
      calls.push(args)
      return CREATED
    }
    await buyFortune(false, undefined, create)
    expect(calls).toEqual([[undefined, undefined]])
  })

  it('reports a non-ApiError with the plain retry message', async () => {
    expect(await buyFortune(false, 'pay', failing(new TypeError('boom')))).toEqual({
      ok: false,
      message: 'Could not buy a fortune. Try again.',
    })
  })
})

describe('buyError', () => {
  it('asks for the standard cookie on INVALID_HORIZON', () => {
    expect(buyError(apiError(400, 'INVALID_HORIZON'), true)).toBe(
      'That cookie is not available right now. Try again with the standard cookie.',
    )
  })

  it('says the payment is refunded on a 503 after a payment was sent', () => {
    expect(buyError(apiError(503, 'UPSTREAM_UNAVAILABLE'), true)).toBe(
      'The fortune could not be made. Your payment is being refunded.',
    )
  })

  it('never claims a refund when no payment was sent', () => {
    expect(buyError(apiError(503, 'UPSTREAM_UNAVAILABLE', 'down', 'retry'), false)).toBe('down retry')
  })

  it('shows the unreachable hint for a client-side UPSTREAM_UNAVAILABLE, not a refund', () => {
    expect(buyError(apiError(0, 'UPSTREAM_UNAVAILABLE', 'Could not reach the API.', 'Try again soon.'), true)).toBe(
      'Try again soon.',
    )
  })

  it('names the fortune fee on 402, not the entry fee', () => {
    const message = buyError(apiError(402, 'UNKNOWN', 'The API returned HTTP 402.', 'Settle the entry fee.'), false)
    expect(message).toBe('Payment is required for this fortune. Settle the fee and try again.')
    expect(message).not.toContain('entry')
  })

  it('falls back to message and hint for other API errors', () => {
    expect(buyError(apiError(500, 'INTERNAL', 'Broke.', 'Retry.'), true)).toBe('Broke. Retry.')
  })
})
