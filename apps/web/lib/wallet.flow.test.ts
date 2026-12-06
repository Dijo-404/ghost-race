import { PrivateKey, Transaction, TransferTransaction } from '@hashgraph/sdk'
import { proto } from '@hiero-ledger/proto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PaymentRequirements } from './pay'

// Fake relay and HashPack: the test decides when a pairing is approved and what the wallet signs.
const fake = vi.hoisted(() => {
  type Deferred = { promise: Promise<unknown>; resolve(v: unknown): void; reject(e: unknown): void }
  const deferred = (): Deferred => {
    let resolve!: Deferred['resolve']
    let reject!: Deferred['reject']
    const promise = new Promise((a, b) => {
      resolve = a
      reject = b
    })
    return { promise, resolve, reject }
  }
  const state = {
    env: { walletConnectProjectId: 'test-project' },
    initCalls: 0,
    connects: 0,
    approval: deferred(),
    topics: new Map<string, unknown>(),
    disconnects: [] as string[],
    failDisconnect: false,
    holdDisconnect: undefined as Promise<unknown> | undefined,
    holdConnect: undefined as Promise<unknown> | undefined,
    holdInit: undefined as Promise<unknown> | undefined,
    holdUnsubscribe: undefined as Promise<unknown> | undefined,
    requests: [] as { method: string; body: string }[],
    reply: async (_body: string): Promise<unknown> => ({}),
    unsubscribed: [] as string[],
    expired: [] as string[],
    keychain: new Set<string>(),
    handlers: new Map<string, (e: unknown) => void>(),
  }
  const client = {
    on: (name: string, fn: (e: unknown) => void) => {
      fake.state.handlers.set(name, fn)
    },
    core: {
      relayer: {
        unsubscribe: async (t: string) => {
          state.unsubscribed.push(t)
          if (state.holdUnsubscribe) await state.holdUnsubscribe
        },
      },
      expirer: {
        del: (t: string) => {
          state.expired.push(t)
        },
      },
      crypto: {
        keychain: { has: (k: string) => state.keychain.has(k) },
        deleteSymKey: async (t: string) => {
          state.keychain.delete(t)
        },
        deleteKeyPair: async (k: string) => {
          state.keychain.delete(k)
        },
      },
    },
    session: {
      get: (t: string) => {
        if (!state.topics.has(t)) throw new Error('Missing or invalid. Record was not found in registry')
        return state.topics.get(t)
      },
      getAll: () => [...state.topics.values()],
      delete: async (t: string) => {
        state.topics.delete(t)
      },
    },
    connect: async () => {
      state.connects += 1
      state.approval = deferred()
      if (state.holdConnect) await state.holdConnect
      return { uri: 'wc:test-uri', approval: () => state.approval.promise }
    },
    disconnect: async ({ topic }: { topic: string }) => {
      if (state.holdDisconnect) await state.holdDisconnect
      if (state.failDisconnect) throw new Error('relay unavailable')
      state.disconnects.push(topic)
      state.topics.delete(topic)
    },
    request: async ({ request }: { request: { method: string; params: { transactionBody: string } } }) => {
      state.requests.push({ method: request.method, body: request.params.transactionBody })
      return state.reply(request.params.transactionBody)
    },
  }
  return { state, client }
})

vi.mock('@walletconnect/sign-client', () => ({
  default: {
    init: async () => {
      fake.state.initCalls += 1
      if (fake.state.holdInit) return fake.state.holdInit
      return fake.client
    },
  },
}))
vi.mock('./env', () => ({ env: fake.state.env }))

const PAYER = '0.0.1001'
const PAY_TO = '0.0.2002'
const FEE = '0.0.7162784'
const AMOUNT = '250000000'
const KEY = PrivateKey.generateED25519()

const REQ: PaymentRequirements = {
  x402Version: 2,
  resource: { url: 'https://api.test/rounds/r1/picks' },
  accepted: {
    scheme: 'exact',
    network: 'hedera:testnet',
    asset: '0.0.0',
    amount: AMOUNT,
    payTo: PAY_TO,
    maxTimeoutSeconds: 60,
    extra: { feePayer: FEE },
  },
}

const session = (accounts = [`hedera:testnet:${PAYER}`], methods = ['hedera_signTransaction'], topic = 't1') => ({
  topic,
  self: { publicKey: `pk-${topic}` },
  namespaces: { hedera: { accounts, methods, events: [], chains: ['hedera:testnet'] } },
})

const settle = () => new Promise((r) => setTimeout(r, 0))
const postMessage = vi.fn()

async function load() {
  vi.resetModules()
  return import('./wallet')
}

// HashPack's reply: a real signature over the body it was handed, optionally over a body it altered.
function signing(alter?: (body: Uint8Array) => Uint8Array) {
  return async (b64: string) => {
    const raw = new Uint8Array(Buffer.from(b64, 'base64'))
    const body = alter ? alter(raw) : raw
    const sigPair = [{ pubKeyPrefix: KEY.publicKey.toBytesRaw(), ed25519: KEY.sign(body) }]
    return { signatureMap: Buffer.from(proto.SignatureMap.encode({ sigPair }).finish()).toString('base64') }
  }
}

// The one-node TransactionBody a transfer freezes to, the bytes HashPack signs.
function bodyOf(tx: Transaction): Uint8Array {
  const list = proto.TransactionList.decode(tx.toBytes())
  const signed = list.transactionList[0]?.signedTransactionBytes ?? new Uint8Array()
  return proto.SignedTransaction.decode(signed).bodyBytes ?? new Uint8Array()
}

async function pairAndConnect(wallet: Awaited<ReturnType<typeof load>>) {
  const p = wallet.connectWallet()
  await settle()
  fake.state.topics.set('t1', session())
  fake.state.approval.resolve(session())
  return p
}

beforeEach(() => {
  fake.state.env.walletConnectProjectId = 'test-project'
  fake.state.initCalls = 0
  fake.state.connects = 0
  fake.state.topics.clear()
  fake.state.disconnects = []
  fake.state.failDisconnect = false
  fake.state.holdDisconnect = undefined
  fake.state.holdConnect = undefined
  fake.state.holdInit = undefined
  fake.state.holdUnsubscribe = undefined
  fake.state.requests = []
  fake.state.unsubscribed = []
  fake.state.expired = []
  fake.state.keychain = new Set()
  fake.state.handlers = new Map()
  fake.state.reply = signing()
  postMessage.mockClear()
  vi.stubGlobal('window', { location: { origin: 'https://ghost.test' }, postMessage })
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(JSON.stringify({ key: { _type: 'ED25519', key: KEY.publicKey.toStringRaw() } }))),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('wallet pairing', () => {
  it('reports no project ID as unreachable and never starts the relay', async () => {
    fake.state.env.walletConnectProjectId = ''
    const wallet = await load()

    await expect(wallet.connectWallet()).rejects.toMatchObject({ code: 'unreachable' })
    expect(fake.state.initCalls).toBe(0)
  })

  it('connects once the project ID is configured', async () => {
    fake.state.env.walletConnectProjectId = ''
    await expect((await load()).connectWallet()).rejects.toMatchObject({ code: 'unreachable' })

    fake.state.env.walletConnectProjectId = 'test-project'
    const wallet = await load()
    const uris: string[] = []
    wallet.subscribePairing((uri) => uris.push(uri))
    const seen: string[] = []
    wallet.subscribeWallet((s) => seen.push(s.status))

    await expect(pairAndConnect(wallet)).resolves.toEqual({ accountId: PAYER })
    expect(uris).toEqual(['wc:test-uri'])
    expect(postMessage).toHaveBeenCalledWith({
      type: 'hedera-extension-connect-gjagmgiddbbciopjhllkdnddhcglnemk',
      pairingString: uris[0],
    }, 'https://ghost.test')
    expect(seen).toEqual(['disconnected', 'connecting', 'connected'])
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
  })

  it('reports a rejected pairing as cancelled and stays disconnected', async () => {
    const wallet = await load()
    const p = wallet.connectWallet()
    await settle()

    fake.state.approval.reject(new Error('User rejected the pairing'))

    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    expect(wallet.getWalletSession()).toBeNull()
  })

  it('gives up on a pairing nobody approves, and drops the approval that arrives late', async () => {
    vi.useFakeTimers()
    const wallet = await load()
    const p = wallet.connectWallet()
    const failed = expect(p).rejects.toMatchObject({ code: 'unreachable' })
    await vi.advanceTimersByTimeAsync(0)

    await vi.advanceTimersByTimeAsync(120_000)
    await failed
    expect(wallet.getWalletSession()).toBeNull()

    fake.state.approval.resolve(session())
    await vi.advanceTimersByTimeAsync(0)

    expect(fake.state.disconnects).toEqual(['t1'])
    expect(wallet.getWalletSession()).toBeNull()
  })

  it('gives up when the relay never starts, and a later tap reuses the same init once it resolves', async () => {
    let release!: (client: unknown) => void
    fake.state.holdInit = new Promise((r) => (release = r))
    vi.useFakeTimers()
    const wallet = await load()
    const seen: string[] = []
    wallet.subscribeWallet((s) => seen.push(s.status))
    const p = wallet.connectWallet()
    const failed = expect(p).rejects.toMatchObject({ code: 'unreachable' })

    await vi.advanceTimersByTimeAsync(120_000)
    await failed

    expect(seen.at(-1)).toBe('disconnected')
    expect(wallet.getWalletSession()).toBeNull()

    release(fake.client)
    vi.useRealTimers()
    await expect(pairAndConnect(wallet)).resolves.toEqual({ accountId: PAYER })
    expect(fake.state.initCalls).toBe(1)
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
  })

  it('emits no pairing link from an attempt that timed out before the relay answered', async () => {
    let release!: () => void
    fake.state.holdConnect = new Promise<void>((r) => (release = r))
    vi.useFakeTimers()
    const wallet = await load()
    const uris: string[] = []
    wallet.subscribePairing((uri) => uris.push(uri))
    const p = wallet.connectWallet()
    const failed = expect(p).rejects.toMatchObject({ code: 'unreachable' })
    await vi.advanceTimersByTimeAsync(0)

    await vi.advanceTimersByTimeAsync(120_000)
    await failed
    release()
    fake.state.approval.resolve(session())
    await vi.advanceTimersByTimeAsync(0)

    expect(uris).toEqual([])
    expect(postMessage).not.toHaveBeenCalled()
  })

  it('emits no pairing link from an attempt the user disconnected before the relay answered', async () => {
    let release!: () => void
    fake.state.holdConnect = new Promise<void>((r) => (release = r))
    const wallet = await load()
    const uris: string[] = []
    wallet.subscribePairing((uri) => uris.push(uri))
    const p = wallet.connectWallet()
    const cancelled = expect(p).rejects.toMatchObject({ code: 'cancelled' })
    await settle()

    await wallet.disconnectWallet()
    release()
    fake.state.approval.resolve(session())
    await settle()

    await cancelled
    expect(uris).toEqual([])
    expect(postMessage).not.toHaveBeenCalled()
  })

  it('joins an open pairing instead of opening a second proposal', async () => {
    const wallet = await load()
    const first = wallet.connectWallet()
    const second = wallet.connectWallet()
    await settle()
    fake.state.approval.resolve(session())

    await expect(Promise.all([first, second])).resolves.toEqual([{ accountId: PAYER }, { accountId: PAYER }])
    expect(fake.state.connects).toBe(1)
    expect(postMessage).toHaveBeenCalledTimes(1)
  })

  it('starts a fresh pairing after a disconnect instead of joining the abandoned one', async () => {
    const wallet = await load()
    const abandoned = wallet.connectWallet()
    await settle()
    const stale = fake.state.approval

    await wallet.disconnectWallet()
    const fresh = pairAndConnect(wallet)
    await settle()
    stale.resolve(session())

    await expect(abandoned).rejects.toMatchObject({ code: 'cancelled' })
    await expect(fresh).resolves.toEqual({ accountId: PAYER })
    expect(fake.state.connects).toBe(2)
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
  })

  it('drops a session whose account is not on testnet or cannot sign, and reports unreachable', async () => {
    for (const s of [session([`hedera:mainnet:${PAYER}`]), session([`hedera:testnet:${PAYER}`], ['hedera_signAndExecuteTransaction'])]) {
      const wallet = await load()
      const p = wallet.connectWallet()
      await settle()
      fake.state.approval.resolve(s)

      await expect(p).rejects.toMatchObject({ code: 'unreachable' })
      expect(wallet.getWalletSession()).toBeNull()
    }
    expect(fake.state.disconnects).toEqual(['t1', 't1'])
  })
})

describe('wallet account changes in the session', () => {
  const fire = (name: string, event: unknown) => fake.state.handlers.get(name)?.(event)

  it('follows a session_update to another testnet account and a reload restores it', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.topics.set('t1', session(['hedera:testnet:0.0.888']))

    fire('session_update', { topic: 't1', params: { namespaces: session(['hedera:testnet:0.0.888']).namespaces } })

    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.888' })
    const reloaded = await load()
    reloaded.subscribeWallet(() => {})
    await settle()
    expect(reloaded.getWalletSession()).toEqual({ accountId: '0.0.888' })
    expect(fake.state.connects).toBe(1)
  })

  it('ignores session_event accountsChanged, including one for another chain', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)

    fire('session_event', { topic: 't1', params: { event: { name: 'accountsChanged', data: ['0.0.888'] }, chainId: 'hedera:testnet' } })
    fire('session_event', { topic: 't1', params: { event: { name: 'accountsChanged', data: ['hedera:mainnet:0.0.9'] }, chainId: 'hedera:mainnet' } })

    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
  })

  it('drops the session from storage when an update leaves no testnet signing account', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.topics.set('t1', session(['hedera:mainnet:0.0.888']))

    fire('session_update', { topic: 't1', params: { namespaces: session(['hedera:mainnet:0.0.888']).namespaces } })
    await settle()

    expect(wallet.getWalletSession()).toBeNull()
    expect(fake.state.disconnects).toEqual(['t1'])
    expect(fake.state.topics.has('t1')).toBe(false)
    const reloaded = await load()
    reloaded.subscribeWallet(() => {})
    await settle()
    expect(reloaded.getWalletSession()).toBeNull()
    expect(fake.state.connects).toBe(1)
  })

  it('signs out when a session_update arrives for a session the SDK no longer holds', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.topics.delete('t1')

    fire('session_update', { topic: 't1', params: { namespaces: session().namespaces } })

    expect(wallet.getWalletSession()).toBeNull()
  })
})

describe('wallet session restore and disconnect', () => {
  it('restores a stored session on load without pairing again', async () => {
    fake.state.topics.set('t1', session())
    const wallet = await load()
    const seen: string[] = []

    wallet.subscribeWallet((s) => seen.push(s.status))
    await settle()

    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
    expect(seen.at(-1)).toBe('connected')
    expect(fake.state.connects).toBe(0)
  })

  it('does not restore a stored session that is on another network', async () => {
    fake.state.topics.set('t1', session([`hedera:mainnet:${PAYER}`]))
    const wallet = await load()

    wallet.subscribeWallet(() => {})
    await settle()

    expect(wallet.getWalletSession()).toBeNull()
  })

  it('clears the account and blocks signing after disconnect', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)

    await wallet.disconnectWallet()

    expect(wallet.getWalletSession()).toBeNull()
    expect(fake.state.disconnects).toEqual(['t1'])
    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toMatchObject({ code: 'unreachable' })
    expect(fake.state.requests).toHaveLength(0)
  })

  it('clears the account even when the relay refuses the disconnect', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.failDisconnect = true

    await expect(wallet.disconnectWallet()).resolves.toBeUndefined()
    expect(wallet.getWalletSession()).toBeNull()
  })

  it('does not connect a pairing that was approved after the user disconnected', async () => {
    const wallet = await load()
    const p = wallet.connectWallet()
    await settle()

    await wallet.disconnectWallet()
    fake.state.approval.resolve(session())

    await expect(p).rejects.toMatchObject({ code: 'cancelled' })
    expect(wallet.getWalletSession()).toBeNull()
    expect(fake.state.disconnects).toEqual(['t1'])
  })
  it('stays signed out after a reload when the relay refuses the disconnect', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.failDisconnect = true
    await wallet.disconnectWallet()

    const reloaded = await load()
    reloaded.subscribeWallet(() => {})
    await settle()

    expect(reloaded.getWalletSession()).toBeNull()
    expect(fake.state.topics.has('t1')).toBe(false)
  })

  it('signs out a session restored after a slow init even when the init finishes late', async () => {
    fake.state.topics.set('t1', session())
    let release!: (client: unknown) => void
    fake.state.holdInit = new Promise((r) => (release = r))
    vi.useFakeTimers()
    const wallet = await load()
    wallet.subscribeWallet(() => {})
    const p = wallet.connectWallet()
    const failed = expect(p).rejects.toMatchObject({ code: 'unreachable' })
    await vi.advanceTimersByTimeAsync(120_000)
    await failed

    release(fake.client)
    await vi.advanceTimersByTimeAsync(0)
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })

    await wallet.disconnectWallet()
    expect(wallet.getWalletSession()).toBeNull()
    expect(fake.state.topics.has('t1')).toBe(false)
  })

  it('signs out when the relay refuses the disconnect and the unsubscribe never resolves', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.failDisconnect = true
    fake.state.holdUnsubscribe = new Promise(() => {})

    await wallet.disconnectWallet()
    expect(wallet.getWalletSession()).toBeNull()
    expect(fake.state.topics.has('t1')).toBe(false)

    const reloaded = await load()
    reloaded.subscribeWallet(() => {})
    await settle()
    expect(reloaded.getWalletSession()).toBeNull()
  })

  it('signs on the client that restored the session, without starting a second init', async () => {
    fake.state.topics.set('t1', session())
    let release!: (client: unknown) => void
    fake.state.holdInit = new Promise((r) => (release = r))
    vi.useFakeTimers()
    const wallet = await load()
    wallet.subscribeWallet(() => {})
    const failed = expect(wallet.connectWallet()).rejects.toMatchObject({ code: 'unreachable' })
    await vi.advanceTimersByTimeAsync(120_000)
    await failed

    release(fake.client)
    await vi.advanceTimersByTimeAsync(0)
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })

    vi.useRealTimers()
    await expect(wallet.signTransfer(REQ, PAYER)).resolves.toEqual(expect.any(String))
    expect(fake.state.initCalls).toBe(1)
  })

  it('does not reuse the session being dropped when connect is pressed during the relay call', async () => {
    fake.state.topics.set('t1', session())
    const wallet = await load()
    wallet.subscribeWallet(() => {})
    await settle()
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })

    let release!: () => void
    fake.state.holdDisconnect = new Promise<void>((r) => (release = r))
    const out = wallet.disconnectWallet()
    const again = wallet.connectWallet()
    await settle()
    expect(fake.state.connects).toBe(1)

    fake.state.approval.resolve(session(undefined, undefined, 't2'))
    await expect(again).resolves.toEqual({ accountId: PAYER })
    release()
    await out

    expect(fake.state.disconnects).toEqual(['t1'])
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
  })

  it('removes the relay subscription, expiry and keys when the relay refuses the disconnect', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.keychain = new Set(['t1', 'pk-t1', 'other'])
    fake.state.failDisconnect = true

    await wallet.disconnectWallet()

    expect(fake.state.topics.has('t1')).toBe(false)
    expect(fake.state.unsubscribed).toEqual(['t1'])
    expect(fake.state.expired).toEqual(['t1'])
    expect([...fake.state.keychain]).toEqual(['other'])
  })

  it('does not restore after the user signed out', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    await wallet.disconnectWallet()

    const reloaded = await load()
    reloaded.subscribeWallet(() => {})
    await settle()

    expect(reloaded.getWalletSession()).toBeNull()
  })

  it('does not restore a stored session that cannot sign', async () => {
    fake.state.topics.set('t1', session(undefined, ['hedera_signAndExecuteTransaction']))
    const wallet = await load()

    wallet.subscribeWallet(() => {})
    await settle()

    expect(wallet.getWalletSession()).toBeNull()
  })

  it('reuses a stored session when connect is pressed before restore finishes', async () => {
    fake.state.topics.set('t1', session())
    const wallet = await load()

    wallet.subscribeWallet(() => {})
    await expect(wallet.connectWallet()).resolves.toEqual({ accountId: PAYER })

    expect(fake.state.connects).toBe(0)
    expect(wallet.getWalletSession()).toEqual({ accountId: PAYER })
  })
})

describe('signing the entry fee', () => {
  it('signs only with hedera_signTransaction and returns a transfer the payer key verifies', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)

    const out = await wallet.signTransfer(REQ, PAYER)

    expect(fake.state.requests.map((r) => r.method)).toEqual(['hedera_signTransaction'])
    const tx = Transaction.fromBytes(new Uint8Array(Buffer.from(out, 'base64'))) as TransferTransaction
    expect(tx.transactionId?.accountId?.toString()).toBe(FEE)
    expect(
      Object.fromEntries(tx.hbarTransfersList.map((t) => [t.accountId.toString(), t.amount.toTinybars().toString()])),
    ).toEqual({ [PAYER]: `-${AMOUNT}`, [PAY_TO]: AMOUNT })
  })

  it('refuses a wallet that signs a different payee', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    const other = bodyOf(wallet.buildTransfer(PAYER, { ...REQ.accepted, payTo: '0.0.9999' }))
    fake.state.reply = signing(() => other)

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toThrow('does not match the payer account')
  })

  it('refuses a wallet that signs a different amount', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    const other = bodyOf(wallet.buildTransfer(PAYER, { ...REQ.accepted, amount: '1' }))
    fake.state.reply = signing(() => other)

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toThrow('does not match the payer account')
  })

  it('refuses tampered body bytes', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.reply = signing((body) => {
      const out = body.slice()
      out[out.length - 3] = (out[out.length - 3] ?? 0) ^ 0x01
      return out
    })

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toThrow('does not match the payer account')
  })

  it('refuses a payment that expired while HashPack was open', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    vi.useFakeTimers({ toFake: ['Date'] })
    fake.state.reply = async (b64) => {
      vi.setSystemTime(Date.now() + 61_000)
      return signing()(b64)
    }

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toThrow('expired while it waited for HashPack')
  })

  it('refuses to return a signature when the user signs out while HashPack is open', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.reply = async (b64) => {
      await wallet.disconnectWallet()
      return signing()(b64)
    }

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toThrow('The wallet changed the account while signing')
    expect(fake.state.requests).toHaveLength(1)
  })

  it('refuses to return a signature when the wallet switches to another account while HashPack is open', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    const other = `hedera:testnet:0.0.5555`
    fake.state.reply = async (b64) => {
      await wallet.disconnectWallet()
      const next = wallet.connectWallet()
      await settle()
      fake.state.topics.set('t2', session([other], undefined, 't2'))
      fake.state.approval.resolve(session([other], undefined, 't2'))
      await expect(next).resolves.toEqual({ accountId: '0.0.5555' })
      return signing()(b64)
    }

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toThrow('The wallet changed the account while signing')
    expect(wallet.getWalletSession()).toEqual({ accountId: '0.0.5555' })
  })

  it('refuses to sign for an account other than the connected one', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)

    await expect(wallet.signTransfer(REQ, '0.0.5555')).rejects.toMatchObject({ code: 'unreachable' })
    expect(fake.state.requests).toHaveLength(0)
  })

  it('sends nothing and reports cancelled when the user rejects in HashPack', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.reply = async () => {
      throw new Error('User rejected the request')
    }

    await expect(wallet.signTransfer(REQ, PAYER)).rejects.toMatchObject({ code: 'cancelled' })
    expect(fake.state.requests).toHaveLength(1)
  })
})


describe('wallet signing that cannot finish', () => {
  it('settles at once when the user signs out while HashPack never answers', async () => {
    const wallet = await load()
    await pairAndConnect(wallet)
    fake.state.reply = () => new Promise(() => {})
    const outcome = wallet.signTransfer(REQ, PAYER).then(() => 'signed', (e: Error) => e.message)
    await settle()

    await wallet.disconnectWallet()

    expect(await outcome).toMatch(/changed the account while signing/)
    expect(wallet.getWalletSession()).toBeNull()
  })

  it('does not open a relay proposal when the relay starts after the attempt timed out', async () => {
    let release!: (client: unknown) => void
    fake.state.holdInit = new Promise((r) => (release = r))
    vi.useFakeTimers()
    const wallet = await load()
    const failed = expect(wallet.connectWallet()).rejects.toMatchObject({ code: 'unreachable' })
    await vi.advanceTimersByTimeAsync(120_000)
    await failed

    release(fake.client)
    await vi.advanceTimersByTimeAsync(0)

    expect(fake.state.connects).toBe(0)
  })
})
