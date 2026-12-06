import { AccountId, Hbar, NftId, TokenId, Transaction, TransactionId, TransferTransaction } from '@hashgraph/sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from './api'
import type { FortuneCreated, PickResponse } from './api.types'
import { mockCurrentRound } from './mock'
import { buildPaymentHeader, payEntry, payFortune, requirementsFrom, type PayDeps, type PayState } from './pay'
import type { PaymentRequirements } from './pay'
import { WalletError } from './wallet'

// Fake WalletConnect client: no relay, no network. Tests fire session events and toggle sessions directly.
const wc = vi.hoisted(() => {
  const handlers = new Map<string, (e: { topic: string; params?: unknown }) => void>()
  const sessions = new Set<string>()
  // The stored session's hedera namespace; the SDK rewrites it before it emits session_update.
  const stored = { accounts: ['hedera:testnet:0.0.123456'], methods: ['hedera_signTransaction'], events: [] as string[] }
  const client = {
    on: (name: string, fn: (e: { topic: string; params?: unknown }) => void) => {
      handlers.set(name, fn)
    },
    session: {
      get: (t: string) => {
        if (!sessions.has(t)) throw new Error('Missing or invalid. Record was not found in registry')
        return { namespaces: { hedera: stored } }
      },
      getAll: () => [...sessions].map((topic) => ({ topic, namespaces: { hedera: { accounts: ['hedera:testnet:0.0.123456'], methods: ['hedera_signTransaction'] } } })),
    },
    connect: async () => ({
      uri: undefined,
      approval: async () => {
        sessions.add('topic-1')
        return { topic: 'topic-1', namespaces: { hedera: { accounts: ['hedera:testnet:0.0.123456'], methods: ['hedera_signTransaction'] } } }
      },
    }),
    request: vi.fn(async (_args: unknown): Promise<unknown> => ({})),
    disconnect: vi.fn(async () => undefined),
  }
  return { client, handlers, sessions, stored, initFailures: { left: 0 } }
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
const SIGNED = 'c2lnbmVkLXRyYW5zYWN0aW9u'
const RESOURCE = 'https://api.test/api/rounds/r/pick'
const BODY_402 = {
  x402Version: 2,
  error: 'payment required',
  resource: { url: RESOURCE },
  accepts: [
    {
      scheme: 'exact',
      network: 'hedera:testnet',
      asset: '0.0.0',
      payTo: '0.0.9999',
      amount: '50000000',
      maxTimeoutSeconds: 60,
      extra: { feePayer: '0.0.7162784' },
    },
  ],
}
const PICK: PickResponse = { pick: { id: ROUND, player: BODY.player, choice: 'UP', paymentTx: '0.0.7162784@1764929110.000000000' } }
const FORTUNE: FortuneCreated = {
  id: 'f-1a2b3c4d',
  commit: { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.1', url: 'https://hashscan.io' },
  deadline: '2026-12-06T10:07:31Z',
  feeTinybar: '1000',
} as FortuneCreated

const REQUIREMENTS = requirementsFrom(BODY_402) as PaymentRequirements

function paymentRequired(body: unknown = BODY_402) {
  return new ApiError({ status: 402, code: 'UNKNOWN', message: 'The API returned HTTP 402.', hint: 'Pay.', body })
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
    signPayment: vi.fn(async () => SIGNED),
    serverPay: vi.fn(async () => SIGNED),
    ...over,
  }
}

function collect() {
  const states: PayState[] = []
  return { states, onState: (s: PayState) => states.push(s) }
}

function decodeHeader(header: string) {
  return JSON.parse(atob(header)) as Record<string, unknown>
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.resetModules()
})

describe('requirementsFrom', () => {
  it('reads the x402 v2 requirement for hedera:testnet', () => {
    expect(REQUIREMENTS).toEqual({
      x402Version: 2,
      resource: { url: RESOURCE },
      accepted: BODY_402.accepts[0],
    })
  })

  it.each([
    ['a v1 body', { ...BODY_402, x402Version: 1 }],
    ['a v1 maxAmountRequired field only', { x402Version: 2, resource: { url: RESOURCE }, accepts: [{ ...BODY_402.accepts[0], amount: undefined, maxAmountRequired: '50000000' }] }],
    ['another network', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], network: 'hedera-testnet' }] }],
    ['mainnet', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], network: 'hedera:mainnet' }] }],
    ['a non HBAR asset', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], asset: '0.0.456' }] }],
    ['another scheme', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], scheme: 'upto' }] }],
    ['a payee that is a URL', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], payTo: 'https://evil.test' }] }],
    ['no fee payer', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], extra: {} }] }],
    ['a zero amount', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], amount: '0' }] }],
    ['an amount over the cap', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], amount: '1000000000001' }] }],
    ['a missing resource', { ...BODY_402, resource: undefined }],
  ])('refuses %s', (_label, body) => {
    expect(requirementsFrom(body)).toBeNull()
  })
})

describe('buildPaymentHeader', () => {
  it('base64-encodes the x402 v2 payment with the signed transaction and accepted requirement', () => {
    const decoded = decodeHeader(buildPaymentHeader(SIGNED, REQUIREMENTS))

    expect(decoded).toEqual({
      x402Version: 2,
      resource: { url: RESOURCE },
      accepted: BODY_402.accepts[0],
      payload: { transaction: SIGNED },
    })
  })
})

describe('payEntry', () => {
  it('goes 402, connecting, signing, settling, settled with exactly one paid retry', async () => {
    const deps = fakeDeps()
    const { states, onState } = collect()

    const res = await payEntry(ROUND, BODY, onState, deps)

    expect(res).toEqual(PICK)
    expect(states.map((s) => s.step)).toEqual(['connecting', 'signing', 'settling', 'settled'])
    expect(states.every((s) => s.message === null)).toBe(true)
    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(deps.pickRound).toHaveBeenNthCalledWith(1, ROUND, BODY, undefined)
    expect(deps.pickRound).toHaveBeenNthCalledWith(2, ROUND, BODY, buildPaymentHeader(SIGNED, REQUIREMENTS))
    expect(deps.signPayment).toHaveBeenCalledWith(REQUIREMENTS, BODY.player)
  })

  it('sends the signed transaction in the paid retry', async () => {
    const deps = fakeDeps()

    await payEntry(ROUND, BODY, undefined, deps)

    const header = (deps.pickRound as unknown as { mock: { calls: unknown[][] } }).mock.calls[1]?.[2] as string
    expect(decodeHeader(header).payload).toEqual({ transaction: SIGNED })
  })

  it('fails after one paid retry on PAYMENT_NOT_SETTLED with the exact not-settled message', async () => {
    const deps = fakeDeps({ pickRound: vi.fn(async (_id, _body, header) => {
      if (!header) throw paymentRequired()
      throw apiError(402, 'PAYMENT_NOT_SETTLED')
    }) as never })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow()

    expect(deps.pickRound).toHaveBeenCalledTimes(2)
    expect(deps.signPayment).toHaveBeenCalledTimes(1)
    expect(states.at(-1)).toEqual({
      step: 'failed',
      message: "Payment didn't settle, your entry wasn't taken. Try again.",
      notTaken: true,
    })
  })

  it('keeps the payment as possibly taken when the paid retry fails with a 503', async () => {
    const deps = fakeDeps({ pickRound: vi.fn(async (_id, _body, header) => {
      if (!header) throw paymentRequired()
      throw apiError(503, 'UPSTREAM_UNAVAILABLE')
    }) as never })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow()

    expect(states.at(-1)?.notTaken).toBeFalsy()
  })

  it('fails after one paid retry on PAYMENT_REPLAYED', async () => {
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

  it.each([
    ['a v1 body', { ...BODY_402, x402Version: 1 }],
    ['the wrong network', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], network: 'hedera-testnet' }] }],
    ['an out of range amount', { ...BODY_402, accepts: [{ ...BODY_402.accepts[0], amount: '99999999999999999999' }] }],
  ])('refuses %s without connecting or paying', async (_label, body) => {
    const deps = fakeDeps({
      pickRound: vi.fn(async () => {
        throw paymentRequired(body)
      }) as never,
    })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow(
      'The payment request was refused. Nothing was charged.',
    )

    expect(deps.connectWallet).not.toHaveBeenCalled()
    expect(deps.signPayment).not.toHaveBeenCalled()
    expect(deps.pickRound).toHaveBeenCalledTimes(1)
    expect(states.at(-1)?.step).toBe('failed')
  })

  it('does not sign when the connected wallet is not the account that picked', async () => {
    const deps = fakeDeps({ connectWallet: vi.fn(async () => ({ accountId: '0.0.999' })) as unknown as PayDeps['connectWallet'] })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow('The connected wallet is 0.0.999. Connect 0.0.123456')

    expect(deps.signPayment).not.toHaveBeenCalled()
    expect(deps.pickRound).toHaveBeenCalledTimes(1)
    expect(states.at(-1)?.step).toBe('failed')
  })

  it('does not retry when the wallet refuses a changed transfer', async () => {
    const deps = fakeDeps({
      signPayment: vi.fn(async () => {
        throw new Error('The wallet changed the payment: amount or payee differs from the requirement.')
      }),
    })
    const { states, onState } = collect()

    await expect(payEntry(ROUND, BODY, onState, deps)).rejects.toThrow('The wallet changed the payment')

    expect(deps.pickRound).toHaveBeenCalledTimes(1)
    expect(states.at(-1)?.step).toBe('failed')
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

    expect(deps.signPayment).toHaveBeenCalledTimes(1)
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

    expect(deps.signPayment).not.toHaveBeenCalled()
    expect(states.at(-1)).toEqual({ step: 'failed', message: 'The entry window closed. Wait for the next round.' })
  })

  it('maps wallet cancel and unreachable to the exact messages', async () => {
    const cancelled = fakeDeps({ signPayment: vi.fn(async () => { throw new WalletError('cancelled') }) })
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

  it('completes a mock pick and fortune without a wallet or a network request', async () => {
    vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true')
    const { connectWallet, signPayment, serverPay } = fakeDeps()
    const deps = { connectWallet, signPayment, serverPay }
    const onState = vi.fn<(state: PayState) => void>()

    await expect(payEntry(mockCurrentRound('entry').id, BODY, onState, deps)).resolves.toMatchObject({ pick: BODY })
    await expect(payFortune(undefined, undefined, deps)).resolves.toMatchObject({ id: expect.any(String) })
    expect(onState.mock.calls.map(([state]) => state.step)).toEqual(['signing', 'settling', 'settled'])
    expect(connectWallet).not.toHaveBeenCalled()
    expect(signPayment).not.toHaveBeenCalled()
    expect(serverPay).not.toHaveBeenCalled()
  })

  it('pays through the server payer only when NEXT_PUBLIC_PAYER_MODE is server', async () => {
    vi.stubEnv('NEXT_PUBLIC_PAYER_MODE', 'server')
    vi.resetModules()
    const pay = await import('./pay')
    const fresh = await import('./api')
    const deps = fakeDeps({
      pickRound: vi.fn(async (_id, _body, header) => {
        if (!header) throw new fresh.ApiError({ status: 402, code: 'UNKNOWN', message: 'x', hint: 'x', body: BODY_402 })
        return PICK
      }) as never,
    })
    const { states, onState } = collect()

    const res = await pay.payEntry(ROUND, BODY, onState, deps)

    expect(res).toEqual(PICK)
    expect(deps.serverPay).toHaveBeenCalledTimes(1)
    expect(deps.connectWallet).not.toHaveBeenCalled()
    expect(deps.signPayment).not.toHaveBeenCalled()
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
    expect(deps.createFortune).toHaveBeenNthCalledWith(2, { horizon: 'speed' }, buildPaymentHeader(SIGNED, REQUIREMENTS))
  })
})

describe('wallet', () => {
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
    Object.assign(wc.stored, { accounts: ['hedera:testnet:0.0.123456'], methods: ['hedera_signTransaction'] })
    wc.client.request.mockReset()
    wc.client.request.mockImplementation(async () => ({}))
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

  it('builds the transfer with the fee payer as transaction account and exact legs', async () => {
    const wallet = await import('./wallet')
    const tx = wallet.buildTransfer('0.0.123456', REQUIREMENTS.accepted) as TransferTransaction
    const decoded = Transaction.fromBytes(tx.toBytes()) as TransferTransaction

    expect(decoded.transactionId?.accountId?.toString()).toBe('0.0.7162784')
    expect(
      Object.fromEntries(decoded.hbarTransfersList.map((t) => [t.accountId.toString(), t.amount.toTinybars().toString()])),
    ).toEqual({ '0.0.123456': '-50000000', '0.0.9999': '50000000' })
  })

  it('asks HashPack for hedera_signTransaction and refuses a reply with no signature map', async () => {
    const wallet = await connectedWallet()

    await expect(wallet.signTransfer(REQUIREMENTS, '0.0.123456')).rejects.toThrow('The wallet returned no signed transaction.')

    expect(wc.client.request).toHaveBeenCalledTimes(1)
    expect(wc.client.request).toHaveBeenCalledWith(
      expect.objectContaining({
        topic: 'topic-1',
        chainId: 'hedera:testnet',
        request: expect.objectContaining({
          method: 'hedera_signTransaction',
          params: expect.objectContaining({ signerAccountId: 'hedera:testnet:0.0.123456' }),
        }),
      }),
    )
    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.123456' })
  })

  it('refuses signed bytes that change the amount, the payee or the fee payer account', async () => {
    const wallet = await import('./wallet')
    const payer = '0.0.123456'
    const signedWith = (accepted: typeof REQUIREMENTS.accepted) => wallet.buildTransfer(payer, accepted).toBytes()

    expect(() => wallet.checkTransfer(signedWith(REQUIREMENTS.accepted), payer, REQUIREMENTS.accepted)).not.toThrow()
    expect(() =>
      wallet.checkTransfer(signedWith({ ...REQUIREMENTS.accepted, amount: '50000001' }), payer, REQUIREMENTS.accepted),
    ).toThrow('The wallet changed the payment')
    expect(() =>
      wallet.checkTransfer(signedWith({ ...REQUIREMENTS.accepted, payTo: '0.0.5555' }), payer, REQUIREMENTS.accepted),
    ).toThrow('The wallet changed the payment')
    expect(() =>
      wallet.checkTransfer(signedWith({ ...REQUIREMENTS.accepted, extra: { feePayer: '0.0.1' } }), payer, REQUIREMENTS.accepted),
    ).toThrow('wrong transaction account')
  })

  it('refuses a doubled payment, an NFT leg and a fee payer leg', async () => {
    const wallet = await import('./wallet')
    const payer = '0.0.123456'
    const raw = (
      legs: [string, bigint][],
      nft = false,
      feePayer = REQUIREMENTS.accepted.extra.feePayer,
    ): Uint8Array => {
      let tx = new TransferTransaction()
        .setTransactionId(TransactionId.generate(AccountId.fromString(feePayer)))
        .setNodeAccountIds([AccountId.fromString('0.0.3')])
      for (const [id, tiny] of legs) tx = tx.addHbarTransfer(AccountId.fromString(id), Hbar.fromTinybars(tiny.toString()))
      if (nft) {
        tx = tx.addNftTransfer(
          new NftId(TokenId.fromString('0.0.5000'), 1),
          AccountId.fromString(payer),
          AccountId.fromString('0.0.666'),
        )
      }
      return tx.freeze().toBytes()
    }
    const want = 50000000n
    const check = (bytes: Uint8Array) => () => wallet.checkTransfer(bytes, payer, REQUIREMENTS.accepted)

    expect(
      check(raw([[payer, -want], [payer, -want], [REQUIREMENTS.accepted.payTo, want], [REQUIREMENTS.accepted.payTo, want]])),
    ).toThrow('The wallet changed the payment')
    expect(check(raw([[payer, -want], [REQUIREMENTS.accepted.payTo, want]], true))).toThrow('token or NFT transfers added')
    const toFeePayer = { ...REQUIREMENTS.accepted, payTo: REQUIREMENTS.accepted.extra.feePayer }
    expect(() =>
      wallet.checkTransfer(wallet.buildTransfer(payer, toFeePayer).toBytes(), payer, toFeePayer),
    ).toThrow('the fee payer moves HBAR')
  })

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

  it('resets to disconnected when the session is gone before signing', async () => {
    const wallet = await connectedWallet()
    wc.sessions.clear()

    await expect(wallet.signTransfer(REQUIREMENTS, '0.0.123456')).rejects.toMatchObject({ code: 'unreachable' })

    expect(wc.client.request).not.toHaveBeenCalled()
    expect(wallet.getWalletSession()).toBeNull()
  })

  it('follows an account switch inside the same session and settles the signing for the old account', async () => {
    const wallet = await connectedWallet()
    wc.client.request.mockImplementationOnce(() => new Promise(() => {}))
    const outcome = wallet.signTransfer(REQUIREMENTS, '0.0.123456').then(() => 'signed', (e: Error) => e.message)
    await new Promise((r) => setTimeout(r, 0))

    wc.stored.accounts = ['hedera:testnet:0.0.777']
    wc.handlers.get('session_update')?.({
      topic: 'topic-1',
      params: { namespaces: { hedera: wc.stored } },
    })

    expect(await outcome).toMatch(/changed the account while signing/)
    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.777' })
  })

  it('ignores session_event accountsChanged and session updates for other topics', async () => {
    const wallet = await connectedWallet()

    wc.handlers.get('session_event')?.({
      topic: 'topic-1',
      params: { event: { name: 'accountsChanged', data: ['hedera:testnet:0.0.888'] }, chainId: 'hedera:testnet' },
    })
    wc.stored.accounts = ['hedera:testnet:0.0.888']
    wc.handlers.get('session_update')?.({
      topic: 'other-topic',
      params: { namespaces: { hedera: wc.stored } },
    })
    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.123456' })
  })

  it('drops the account when a session update leaves no account that can sign', async () => {
    const wallet = await connectedWallet()
    const seen: string[] = []
    wallet.subscribeWallet((s) => seen.push(s.status))

    wc.stored.methods = []
    wc.handlers.get('session_update')?.({
      topic: 'topic-1',
      params: { namespaces: { hedera: wc.stored } },
    })

    expect(wallet.getWalletSession()).toBeNull()
    expect(seen.at(-1)).toBe('disconnected')
  })

})
