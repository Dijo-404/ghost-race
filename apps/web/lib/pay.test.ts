import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import type { FortuneCreated, PickResponse } from './api.types'
import { buildPaymentHeader, payEntry, payFortune, type PayDeps, type PayState } from './pay'
import { WalletError } from './wallet'

const ROUND = 'r-2026-12-05T10:40Z'
const BODY = { choice: 'UP' as const, player: '0.0.123456' }
const TX = '0.0.123456@1764929110.000000000'
const REQ = {
  scheme: 'exact',
  network: 'hedera-testnet',
  asset: 'HBAR',
  payTo: '0.0.9999',
  maxAmountRequired: '50000000',
  resource: 'https://api.test/api/rounds/r/pick',
  maxTimeoutSeconds: 60,
}
const PICK: PickResponse = { pick: { id: ROUND, player: BODY.player, choice: 'UP', paymentTx: TX } }
const FORTUNE: FortuneCreated = {
  id: 'f-1a2b3c4d',
  commit: { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.1', url: 'https://hashscan.io' },
  deadline: '2026-12-06T10:07:31Z',
  feeTinybar: '1000',
} as FortuneCreated

function paymentRequired(code: 'UNKNOWN' | 'PAYMENT_NOT_SETTLED' = 'UNKNOWN', body: unknown = { accepts: [REQ] }) {
  return new ApiError({ status: 402, code, message: 'The API returned HTTP 402.', hint: 'Pay.', body })
}

function apiError(status: number, code: ConstructorParameters<typeof ApiError>[0]['code']) {
  return new ApiError({ status, code, message: 'The API said no.', hint: 'Try again.', body: null })
}

// Fakes that fail the test if anything reaches the network.
function fakeDeps(over: Partial<PayDeps> = {}): PayDeps {
  vi.stubGlobal('fetch', () => {
    throw new Error('network must not be used in unit tests')
  })
  return {
    pickRound: vi.fn(async (_id, _body, header) => {
      if (!header) throw paymentRequired()
      return PICK
    }) as unknown as PayDeps['pickRound'],
    createFortune: vi.fn(async (_body, header) => {
      if (!header) throw paymentRequired()
      return FORTUNE
    }) as unknown as PayDeps['createFortune'],
    connectWallet: vi.fn(async () => ({ accountId: BODY.player })) as unknown as PayDeps['connectWallet'],
    transferHbar: vi.fn(async () => TX),
    serverPay: vi.fn(async () => TX),
    ...over,
  }
}

function collect() {
  const states: PayState[] = []
  return { states, onState: (s: PayState) => states.push(s) }
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('buildPaymentHeader', () => {
  it('base64-encodes the x402 v1 payment JSON', () => {
    const header = buildPaymentHeader(TX)
    const decoded = JSON.parse(atob(header))

    expect(decoded).toEqual({
      x402Version: 1,
      scheme: 'exact',
      network: 'hedera-testnet',
      payload: { transaction: TX },
    })
    expect(header).toMatch(/^[A-Za-z0-9+/]+=*$/)
  })
})

describe('payEntry', () => {
  it('goes 402, connecting, signing, settling, settled with exactly one retry', async () => {
    const deps = fakeDeps()
    const { states, onState } = collect()

    const res = await payEntry(ROUND, BODY, onState, deps)

    expect(res).toEqual(PICK)
    expect(states.map((s) => s.step)).toEqual(['connecting', 'signing', 'settling', 'settled'])
    expect(states.every((s) => s.message === null)).toBe(true)
    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(deps.pickRound).toHaveBeenNthCalledWith(1, ROUND, BODY, undefined)
    expect(deps.pickRound).toHaveBeenNthCalledWith(2, ROUND, BODY, buildPaymentHeader(TX))
  })

  it('fails after one retry when the second answer is another 402', async () => {
    const deps = fakeDeps({ pickRound: vi.fn(async () => { throw paymentRequired('PAYMENT_NOT_SETTLED') }) as never })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow('The API returned HTTP 402.')

    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(states.at(-1)).toEqual({
      step: 'failed',
      message: "Payment didn't settle, your entry wasn't taken. Try again.",
    })
  })

  it('fails after one retry on PAYMENT_REPLAYED', async () => {
    let calls = 0
    const deps = fakeDeps({
      pickRound: vi.fn(async () => {
        calls += 1
        if (calls === 1) throw paymentRequired()
        throw apiError(409, 'PAYMENT_REPLAYED')
      }) as never,
    })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow('The API said no.')

    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(states.at(-1)).toEqual({
      step: 'failed',
      message: 'This payment was already used. Start the pick again.',
    })
  })

  it('does not pay when the 402 body has no usable requirements', async () => {
    const deps = fakeDeps({
      pickRound: vi.fn(async () => {
        throw paymentRequired('UNKNOWN', { accepts: [{ ...REQ, payTo: 'https://evil.test' }] })
      }) as never,
    })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toBeInstanceOf(ApiError)

    expect(deps.connectWallet).not.toHaveBeenCalled()
    expect(deps.pickRound).toHaveBeenCalledTimes(1)
    expect(states.at(-1)?.step).toBe('failed')
  })

  it('maps an entry closed answer to the exact message without paying', async () => {
    const deps = fakeDeps({ pickRound: vi.fn(async () => { throw apiError(409, 'ENTRY_CLOSED') }) as never })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow()

    expect(deps.transferHbar).not.toHaveBeenCalled()
    expect(states.at(-1)).toEqual({ step: 'failed', message: 'The entry window closed. Wait for the next round.' })
  })

  it('maps wallet cancel and unreachable to the exact messages', async () => {
    const cancelled = fakeDeps({ transferHbar: vi.fn(async () => { throw new WalletError('cancelled') }) })
    const a = collect()
    await expect(payEntry(ROUND, BODY, a.onState, cancelled)).rejects.toThrow()
    expect(a.states.at(-1)).toEqual({
      step: 'failed',
      message: 'You cancelled the payment in HashPack. Nothing was charged.',
    })

    const unreachable = fakeDeps({ connectWallet: vi.fn(async () => { throw new WalletError('unreachable') }) as never })
    const b = collect()
    await expect(payEntry(ROUND, BODY, b.onState, unreachable)).rejects.toThrow()
    expect(b.states.at(-1)).toEqual({
      step: 'failed',
      message: 'Could not reach the wallet. Open HashPack and try again.',
    })
  })

  it('pays through the server payer only when NEXT_PUBLIC_PAYER_MODE is server', async () => {
    vi.stubEnv('NEXT_PUBLIC_PAYER_MODE', 'server')
    vi.resetModules()
    const pay = await import('./pay')
    const fresh = await import('./api')
    const deps = fakeDeps({
      pickRound: vi.fn(async (_id, _body, header) => {
        if (!header) throw new fresh.ApiError({ status: 402, code: 'UNKNOWN', message: 'x', hint: 'x', body: { accepts: [REQ] } })
        return PICK
      }) as never,
    })
    const { states, onState } = collect()

    const res = await pay.payEntry(ROUND, BODY, onState, deps)

    expect(res).toEqual(PICK)
    expect(deps.serverPay).toHaveBeenCalledTimes(1)
    expect(deps.connectWallet).not.toHaveBeenCalled()
    expect(deps.transferHbar).not.toHaveBeenCalled()
    expect(states.at(-1)?.step).toBe('settled')
  })
})

describe('payFortune', () => {
  it('pays the fortune fee and passes the horizon on the retry', async () => {
    const deps = fakeDeps()
    const { states, onState } = collect()

    const res = await payFortune('speed', onState, deps)

    expect(res).toEqual(FORTUNE)
    expect(states.at(-1)?.step).toBe('settled')
    expect(deps.createFortune).toHaveBeenNthCalledWith(1, { horizon: 'speed' }, undefined)
    expect(deps.createFortune).toHaveBeenNthCalledWith(2, { horizon: 'speed' }, buildPaymentHeader(TX))
  })
})

describe('wallet', () => {
  it('reports disconnected first and refuses to connect without a WalletConnect project ID', async () => {
    vi.stubEnv('NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', '')
    vi.resetModules()
    const wallet = await import('./wallet')
    const seen: string[] = []

    const stop = wallet.subscribeWallet((s) => seen.push(s.status))
    stop()

    expect(seen).toEqual(['disconnected'])
    await expect(wallet.connectWallet()).rejects.toMatchObject({ code: 'unreachable' })
    expect(wallet.getWalletSession()).toBeNull()
  })
})
