import { describe, expect, it } from 'vitest'
import { ApiError } from '../../lib/api'
import type { FortuneCreated, FortuneRequest } from '../../lib/api.types'
import { buildPaymentHeader, payFortune, requirementsFrom, type PayDeps } from '../../lib/pay'
import type { WalletSession } from '../../lib/wallet'
import { WalletError } from '../../lib/wallet'
import { buyError, buyFortune } from './buy'

const CREATED: FortuneCreated = {
  id: 'f-1a2b3c4d',
  commit: { topicId: '0.0.7001', sequence: 3001, consensusTimestamp: '1.000000000', url: 'https://example.test' },
  deadline: '2026-12-06T10:07:31Z',
  feeTinybar: '25000000',
}

const REQUIREMENTS = {
  x402Version: 2,
  resource: { url: '/api/fortunes' },
  accepts: [
    {
      scheme: 'exact',
      network: 'hedera:testnet',
      asset: '0.0.0',
      payTo: '0.0.7001',
      amount: '25000000',
      maxTimeoutSeconds: 60,
      extra: { feePayer: '0.0.7162784' },
    },
  ],
}

function apiError(status: number, code: ApiError['code'], message = 'msg', hint = 'hint', body: unknown = null) {
  return new ApiError({ status, code, message, hint, body })
}

type Call = { body?: FortuneRequest; header?: string }

// Fake API: answers each call from `replies` in order, the last reply repeats.
function fakeApi(replies: Array<FortuneCreated | Error>) {
  const calls: Call[] = []
  const deps: Partial<PayDeps> = {
    createFortune: async (body, header) => {
      calls.push({ body, header })
      const reply = replies[Math.min(calls.length, replies.length) - 1]
      if (reply instanceof Error) throw reply
      return reply as FortuneCreated
    },
    connectWallet: async () => ({}) as WalletSession,
    signPayment: async () => 'tx-1',
    serverPay: async () => 'tx-1',
  }
  return { calls, pay: (speed = false) => buyFortune(speed, (h, s) => payFortune(h, s, deps)) }
}

describe('buyFortune', () => {
  it('pays after a 402 and retries with the payment header', async () => {
    const api = fakeApi([apiError(402, 'UNKNOWN', 'msg', 'hint', REQUIREMENTS), CREATED])
    expect(await api.pay()).toEqual({ ok: true, id: 'f-1a2b3c4d' })
    expect(api.calls).toHaveLength(2)
    expect(api.calls[0]?.header).toBeUndefined()
    expect(api.calls[1]?.header).toBe(buildPaymentHeader('tx-1', requirementsFrom(REQUIREMENTS)!))
  })

  it('sends the speed horizon in the request', async () => {
    const api = fakeApi([CREATED])
    await api.pay(true)
    expect(api.calls[0]?.body).toEqual({ horizon: 'speed' })
  })

  it('sends no body for the standard cookie', async () => {
    const api = fakeApi([CREATED])
    await api.pay()
    expect(api.calls[0]?.body).toBeUndefined()
  })

  it('shows the standard cookie message on INVALID_HORIZON before any payment', async () => {
    const api = fakeApi([apiError(400, 'INVALID_HORIZON')])
    expect(await api.pay(true)).toEqual({
      ok: false,
      message: 'That cookie is not available right now. Try again with the standard cookie.',
    })
    expect(api.calls).toHaveLength(1)
  })

  it('says the payment is refunded when the API fails 503 after payment', async () => {
    const api = fakeApi([apiError(402, 'UNKNOWN', 'msg', 'hint', REQUIREMENTS), apiError(503, 'UPSTREAM_UNAVAILABLE')])
    expect(await api.pay()).toEqual({
      ok: false,
      message: 'The fortune could not be made. Your payment is being refunded.',
    })
  })

  it('shows the not-settled message when the retry is answered 402 after signing', async () => {
    const api = fakeApi([apiError(402, 'UNKNOWN', 'msg', 'hint', REQUIREMENTS), apiError(402, 'PAYMENT_NOT_SETTLED')])
    expect(await api.pay()).toEqual({
      ok: false,
      message: "Payment didn't settle, your entry wasn't taken. Try again.",
    })
  })

  it('does not claim a refund for a 503 before any payment', async () => {
    const api = fakeApi([apiError(503, 'UPSTREAM_UNAVAILABLE', 'down', 'retry')])
    expect(await api.pay()).toEqual({ ok: false, message: 'down retry' })
  })

  it('shows the wallet message when the payment is cancelled, with no API call', async () => {
    const calls: Call[] = []
    const result = await buyFortune(false, (h, s) =>
      payFortune(h, s, {
        createFortune: async (b, header) => {
          calls.push({ body: b, header })
          throw apiError(402, 'UNKNOWN', 'msg', 'hint', REQUIREMENTS)
        },
        connectWallet: async () => {
          throw new WalletError('cancelled')
        },
      }),
    )
    expect(result).toEqual({
      ok: false,
      message: 'You cancelled the payment in HashPack. Nothing was charged.',
    })
    expect(calls).toHaveLength(1)
  })

  it('reports a non-ApiError with the plain retry message', async () => {
    const result = await buyFortune(false, async () => {
      throw new TypeError('boom')
    })
    expect(result).toEqual({ ok: false, message: 'Could not buy a fortune. Try again.' })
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
