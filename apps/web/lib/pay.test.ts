import { Transaction, type TransferTransaction } from '@hashgraph/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import type { FortuneCreated, PickResponse } from './api.types'
import { buildPaymentHeader, payEntry, payFortune, type PayDeps, type PayState } from './pay'
import type { PaymentRequirements } from './pay'
import { WalletError } from './wallet'

// Fake WalletConnect client: no relay, no network. Tests fire session events and toggle sessions directly.
const wc = vi.hoisted(() => {
  const handlers = new Map<string, (e: { topic: string }) => void>()
  const sessions = new Set<string>()
  const client = {
    on: (name: string, fn: (e: { topic: string }) => void) => {
      handlers.set(name, fn)
    },
    session: {
      get: (t: string) => {
        if (!sessions.has(t)) throw new Error('Missing or invalid. Record was not found in registry')
        return {}
      },
    },
    connect: async () => ({
      uri: undefined,
      approval: async () => {
        sessions.add('topic-1')
        return { topic: 'topic-1', namespaces: { hedera: { accounts: ['hedera:testnet:0.0.123456'] } } }
      },
    }),
    request: vi.fn(async (_args: unknown) => ({ transactionId: '0.0.123456@1764929110.000000000' })),
    disconnect: vi.fn(async () => undefined),
  }
  return { client, handlers, sessions, initFailures: { left: 0 } }
})

vi.mock('@walletconnect/sign-client', () => ({
  default: {
    init: async () => {
      if (wc.initFailures.left > 0) {
        wc.initFailures.left -= 1
        throw new Error('relay unavailable')
      }
      return wc.client
    },
  },
}))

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

  it('fails after one retry when the second answer is another 402, with the exact not-settled message', async () => {
    const deps = fakeDeps({ pickRound: vi.fn(async () => { throw paymentRequired('PAYMENT_NOT_SETTLED') }) as never })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow('The API returned HTTP 402.')

    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(deps.transferHbar).toHaveBeenCalledTimes(1)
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

  it('refuses requirements that are not exact HBAR on the network, or out of range, without paying', async () => {
    const bad = [
      { ...REQ, payTo: 'https://evil.test' },
      { ...REQ, scheme: 'upto' },
      { ...REQ, asset: 'USDC' },
      { ...REQ, network: 'hedera-mainnet' },
      { ...REQ, maxAmountRequired: '0' },
      { ...REQ, maxAmountRequired: '99999999999999999999' },
      { ...REQ, maxAmountRequired: '1000000000001' },
    ]
    for (const req of bad) {
      const deps = fakeDeps({
        pickRound: vi.fn(async () => {
          throw paymentRequired('UNKNOWN', { accepts: [req] })
        }) as never,
      })
      const { states, onState } = collect()

      await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow(
        'The payment request was refused. Nothing was charged.',
      )

      expect(deps.connectWallet).not.toHaveBeenCalled()
      expect(deps.transferHbar).not.toHaveBeenCalled()
      expect(deps.pickRound).toHaveBeenCalledTimes(1)
      expect(states.at(-1)?.step).toBe('failed')
    }
  })

  it.each([0, 503])('keeps the paid state when the API stays down after payment (status %i)', async (status) => {
    const deps = fakeDeps({
      pickRound: vi.fn(async (_id, _body, header) => {
        if (!header) throw paymentRequired()
        throw apiError(status, 'UPSTREAM_UNAVAILABLE')
      }) as never,
    })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow()

    expect(deps.transferHbar).toHaveBeenCalledTimes(1)
    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(states.at(-1)).toEqual({
      step: 'failed',
      message: 'The payment was sent but the API could not confirm it. Do not pay again. Check HashPack first.',
    })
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
  const REQUIREMENTS = REQ as PaymentRequirements

  async function connectedWallet() {
    vi.stubEnv('NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', 'test-project')
    vi.stubGlobal('window', { location: { origin: 'https://ghost.test' } })
    vi.resetModules()
    const wallet = await import('./wallet')
    await wallet.connectWallet()
    return wallet
  }

  beforeEach(() => {
    wc.sessions.clear()
    wc.client.request.mockClear()
    wc.initFailures.left = 0
  })

  it('retries the relay after a failed init instead of caching the rejection', async () => {
    vi.stubEnv('NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID', 'test-project')
    vi.stubGlobal('window', { location: { origin: 'https://ghost.test' } })
    vi.resetModules()
    const wallet = await import('./wallet')
    wc.initFailures.left = 1

    await expect(wallet.connectWallet()).rejects.toMatchObject({ code: 'unreachable' })
    await expect(wallet.connectWallet()).resolves.toEqual({ accountId: '0.0.123456' })
  })

  it('freezes a transfer from the connected account to payTo for the exact amount', async () => {
    const wallet = await connectedWallet()

    await expect(wallet.transferHbar(REQUIREMENTS)).resolves.toBe(TX)

    expect(wc.client.request).toHaveBeenCalledTimes(1)
    const args = wc.client.request.mock.calls[0]?.[0] as {
      topic: string
      chainId: string
      request: { method: string; params: { signerAccountId: string; transactionList: string } }
    }
    expect(args).toMatchObject({
      topic: 'topic-1',
      chainId: 'hedera:testnet',
      request: {
        method: 'hedera_signAndExecuteTransaction',
        params: { signerAccountId: 'hedera:testnet:0.0.123456' },
      },
    })
    const bytes = Uint8Array.from(atob(args.request.params.transactionList), (c) => c.charCodeAt(0))
    const tx = Transaction.fromBytes(bytes) as TransferTransaction
    expect(
      Object.fromEntries(tx.hbarTransfersList.map((t) => [t.accountId.toString(), t.amount.toTinybars().toString()])),
    ).toEqual({ '0.0.123456': '-50000000', '0.0.9999': '50000000' })
  })

  it.each([undefined, '', 'not-a-tx-id', '0.0.123456@1764929110'])(
    'refuses a wallet reply with transactionId %j',
    async (transactionId) => {
      const wallet = await connectedWallet()
      wc.client.request.mockImplementationOnce(async () => ({ transactionId }) as never)

      await expect(wallet.transferHbar(REQUIREMENTS)).rejects.toThrow('The wallet returned no transaction ID.')

      expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.123456' })
    },
  )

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

  it.each(['session_delete', 'session_expire'])('drops the session on %s so the next payment pairs again', async (event) => {
    const wallet = await connectedWallet()
    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.123456' })
    const seen: string[] = []
    wallet.subscribeWallet((s) => seen.push(s.status))

    wc.handlers.get(event)?.({ topic: 'topic-1' })

    expect(wallet.getWalletSession()).toBeNull()
    expect(seen.at(-1)).toBe('disconnected')
  })

  it('ignores session events for another topic', async () => {
    const wallet = await connectedWallet()

    wc.handlers.get('session_delete')?.({ topic: 'other-topic' })

    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.123456' })
  })

  it('resets to disconnected when the session is gone before a transfer', async () => {
    const wallet = await connectedWallet()
    wc.sessions.clear()

    await expect(wallet.transferHbar(REQUIREMENTS)).rejects.toMatchObject({ code: 'unreachable' })

    expect(wc.client.request).not.toHaveBeenCalled()
    expect(wallet.getWalletSession()).toBeNull()
  })

  it('resets to disconnected when the request fails and the session is gone', async () => {
    const wallet = await connectedWallet()
    wc.client.request.mockImplementationOnce(async () => {
      wc.sessions.delete('topic-1')
      throw new Error('Session expired')
    })

    await expect(wallet.transferHbar(REQUIREMENTS)).rejects.toMatchObject({ code: 'unreachable' })

    expect(wallet.getWalletSession()).toBeNull()
  })

  it('keeps the session when the user cancels the transfer in HashPack', async () => {
    const wallet = await connectedWallet()
    wc.client.request.mockImplementationOnce(async () => {
      throw new Error('User rejected the request')
    })

    await expect(wallet.transferHbar(REQUIREMENTS)).rejects.toMatchObject({ code: 'cancelled' })

    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.123456' })
  })
})
