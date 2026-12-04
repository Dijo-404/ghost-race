import { Client, PrivateKey, Transaction, TransferTransaction } from '@hashgraph/sdk'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { payerSigner, type Signer, type Terms } from '@ghost/pay'
import { liveCtx, parseRequirements, payCheck, payFortune, payPick, quotePick, runPay, type Ctx } from './pay.js'

const GHOST = '0.0.900'
const PAYER = '0.0.123456'
const API = 'http://api.test'
const FEE = '50000000'
const FEE_PAYER = '0.0.7162784'
const TERMS: Terms = { ghost: GHOST, network: 'hedera:testnet', maxTinybar: FEE }
const RESOURCE = { url: 'http://api.test/api/rounds/r-1/pick' }
const ACCEPT = { scheme: 'exact', network: 'hedera:testnet', asset: '0.0.0', payTo: GHOST, amount: FEE, maxTimeoutSeconds: 60, extra: { feePayer: FEE_PAYER } }
const REQ = { x402Version: 2, resource: RESOURCE, ...ACCEPT }

type Hit = { path: string; header?: string; body: unknown }

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
}

function fakeApi(
  over: { payTo?: string; asset?: string; network?: string; amount?: string; paid?: () => Response; accepts?: unknown; replayOk?: boolean } = {},
) {
  const hits: Hit[] = []
  const seen = new Set<string>()
  const fetch: typeof globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(url)).pathname
    const headers = init?.headers as Record<string, string>
    const header = headers['PAYMENT-SIGNATURE']
    hits.push({ path, header, body: JSON.parse(String(init?.body)) })
    if (header === undefined) {
      if (over.accepts !== undefined) return json(402, { x402Version: 2, resource: RESOURCE, accepts: over.accepts })
      return json(402, {
        x402Version: 2,
        error: 'payment required',
        resource: RESOURCE,
        accepts: [
          {
            ...ACCEPT,
            network: over.network ?? 'hedera:testnet',
            asset: over.asset ?? '0.0.0',
            payTo: over.payTo ?? GHOST,
            amount: over.amount ?? FEE,
          },
        ],
      })
    }
    if (!over.replayOk && seen.has(header)) return json(409, { error: { code: 'PAYMENT_REPLAYED', message: 'Payment already used.', hint: 'Pay again.' } })
    seen.add(header)
    if (over.paid !== undefined) return over.paid()
    if (path.endsWith('/pick')) {
      return json(200, { pick: { id: 'r-1', player: PAYER, choice: 'UP', paymentTx: '0.0.123456@1.000000000' } })
    }
    return json(200, { id: 'f-1a2b', commit: { topicId: '0.0.5' }, deadline: '2026-12-06T10:07:31Z', feeTinybar: '1' })
  }) as typeof globalThis.fetch
  return { fetch, hits }
}

function signer() {
  return vi.fn<Signer>(async () => 'hdr-1')
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('parseRequirements', () => {
  it('keeps every accepts[0] field and the top-level resource', () => {
    expect(parseRequirements({ x402Version: 2, resource: RESOURCE, accepts: [ACCEPT] })).toEqual(REQ)
  })

  it('rejects a 402 body without accepts', () => {
    expect(() => parseRequirements({ x402Version: 2 })).toThrow('no usable accepts[0]')
  })

  it('rejects a non-numeric amount', () => {
    expect(() => parseRequirements({ x402Version: 2, resource: RESOURCE, accepts: [{ ...ACCEPT, amount: '5.5' }] })).toThrow('no usable accepts[0]')
  })

  it.each(['scheme', 'maxTimeoutSeconds', 'amount'])('rejects accepts[0] without %s', (field) => {
    const entry: Record<string, unknown> = { ...ACCEPT }
    delete entry[field]
    expect(() => parseRequirements({ x402Version: 2, resource: RESOURCE, accepts: [entry] })).toThrow('no usable accepts[0]')
  })

  it('rejects a 402 body without resource or without extra.feePayer', () => {
    expect(() => parseRequirements({ x402Version: 2, accepts: [ACCEPT] })).toThrow('no usable accepts[0]')
    expect(() => parseRequirements({ x402Version: 2, resource: RESOURCE, accepts: [{ ...ACCEPT, extra: {} }] })).toThrow('no usable accepts[0]')
  })

  it('rejects a 402 body without x402Version', () => {
    expect(() => parseRequirements({ accepts: [ACCEPT], resource: RESOURCE })).toThrow('no usable accepts[0]')
  })
})

describe('payCheck', () => {
  it('passes three rows, replays the identical header, pays once', async () => {
    const api = fakeApi()
    const sign = signer()
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })
    expect(rows.map((r) => r.pass)).toEqual([true, true, true])
    expect(rows[2]?.detail).toBe('409 PAYMENT_REPLAYED')
    expect(sign).toHaveBeenCalledTimes(1)
    expect(sign.mock.calls[0]?.[0]).toEqual(REQ)
    expect(api.hits.map((h) => h.header)).toEqual([undefined, 'hdr-1', 'hdr-1'])
    expect(api.hits[0]?.path).toBe('/api/rounds/r-1/pick')
  })

  it('fails the row and never pays when payTo differs from the ghost account', async () => {
    const api = fakeApi({ payTo: '0.0.777' })
    const sign = signer()
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })
    expect(rows[0]).toMatchObject({ pass: false })
    expect(rows[0]?.detail).toContain('differs from GHOST_ACCOUNT_ID')
    expect(sign).not.toHaveBeenCalled()
    expect(api.hits).toHaveLength(1)
  })

  it('fails the row for a non-HBAR asset', async () => {
    const api = fakeApi({ asset: 'USDC' })
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: signer() })
    expect(rows[0]?.pass).toBe(false)
    expect(rows[0]?.detail).toContain('expected 0.0.0')
  })

  it('fails the row and never pays for a network other than expected', async () => {
    const api = fakeApi({ network: 'hedera-mainnet' })
    const sign = signer()
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })
    expect(rows[0]?.pass).toBe(false)
    expect(rows[0]?.detail).toContain('expected hedera:testnet')
    expect(sign).not.toHaveBeenCalled()
  })

  it('fails the row and never pays for an amount above the expected fee', async () => {
    const api = fakeApi({ amount: '999999999999999999' })
    const sign = signer()
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })
    expect(rows[0]?.pass).toBe(false)
    expect(rows[0]?.detail).toContain('exceeds expected fee')
    expect(sign).not.toHaveBeenCalled()
  })

  it('does not retry a failed paid call and skips the replay', async () => {
    const api = fakeApi({ paid: () => json(500, { error: { code: 'INTERNAL', message: 'boom', hint: 'retry later' } }) })
    const sign = signer()
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })
    expect(rows.map((r) => r.pass)).toEqual([true, false, false])
    expect(rows[1]?.detail).toContain('INTERNAL')
    expect(rows[2]?.detail).toContain('skipped')
    expect(sign).toHaveBeenCalledTimes(1)
    expect(api.hits).toHaveLength(2)
  })

  it('fails the replay row when the server accepts the replayed header', async () => {
    const api = fakeApi({ replayOk: true })
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: signer() })
    expect(rows.map((r) => r.pass)).toEqual([true, true, false])
    expect(rows[2]?.detail).toContain('HTTP 200')
  })
})

describe('payPick', () => {
  it('pays and returns the pick, with the round id encoded in the path', async () => {
    const api = fakeApi()
    const pick = await payPick({ apiUrl: API, fetch: api.fetch, roundId: 'r/1', choice: 'DOWN', player: PAYER, terms: TERMS, signPayment: signer() })
    expect(pick).toEqual({ id: 'r-1', player: PAYER, choice: 'UP', paymentTx: '0.0.123456@1.000000000' })
    expect(api.hits[0]?.path).toBe('/api/rounds/r%2F1/pick')
    expect(api.hits[0]?.body).toEqual({ choice: 'DOWN', player: PAYER })
  })

  it('does not retry a failed paid call', async () => {
    const api = fakeApi({ paid: () => json(409, { error: { code: 'ENTRY_CLOSED', message: 'Closed.', hint: 'Wait.' } }) })
    await expect(
      payPick({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: signer() }),
    ).rejects.toThrow('ENTRY_CLOSED')
    expect(api.hits).toHaveLength(2)
  })

  it.each([
    ['payTo', { payTo: '0.0.777' }],
    ['asset', { asset: 'USDC' }],
    ['network', { network: 'hedera-mainnet' }],
    ['amount', { amount: '999999999999999999' }],
  ])('refuses a 402 with a different %s and never signs', async (_, over) => {
    const api = fakeApi(over)
    const sign = signer()
    await expect(payPick({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })).rejects.toThrow()
    expect(sign).not.toHaveBeenCalled()
    expect(api.hits).toHaveLength(1)
  })

  it('reads the expected terms from env when none are given', async () => {
    setTermEnv()
    const api = fakeApi()
    const sign = signer()
    await payPick({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, signPayment: sign })
    expect(sign).toHaveBeenCalledTimes(1)
  })

  it('names the missing env var and sends nothing when no terms are given', async () => {
    setTermEnv()
    delete process.env.ENTRY_FEE_TINYBAR
    const api = fakeApi()
    const sign = signer()
    await expect(payPick({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, signPayment: sign })).rejects.toThrow(
      'ENTRY_FEE_TINYBAR',
    )
    expect(api.hits).toHaveLength(0)
    expect(sign).not.toHaveBeenCalled()
  })
})

describe('payFortune', () => {
  it('pays and returns id, commit and deadline', async () => {
    const api = fakeApi()
    const sign = signer()
    const fortune = await payFortune({ apiUrl: API, fetch: api.fetch, buyer: PAYER, horizon: 'speed', terms: TERMS, signPayment: sign })
    expect(fortune).toEqual({ id: 'f-1a2b', commit: { topicId: '0.0.5' }, deadline: '2026-12-06T10:07:31Z' })
    expect(api.hits[0]?.body).toEqual({ buyer: PAYER, horizon: 'speed' })
    expect(sign).toHaveBeenCalledTimes(1)
  })

  it('does not sign when the 402 has no usable requirements', async () => {
    const api = fakeApi({ accepts: [] })
    const sign = signer()
    await expect(payFortune({ apiUrl: API, fetch: api.fetch, buyer: PAYER, terms: TERMS, signPayment: sign })).rejects.toThrow('no usable accepts[0]')
    expect(sign).not.toHaveBeenCalled()
  })

  it.each([
    ['payTo', { payTo: '0.0.777' }],
    ['asset', { asset: 'USDC' }],
    ['network', { network: 'hedera-mainnet' }],
    ['amount', { amount: '999999999999999999' }],
  ])('refuses a 402 with a different %s and never signs', async (_, over) => {
    const api = fakeApi(over)
    const sign = signer()
    await expect(payFortune({ apiUrl: API, fetch: api.fetch, buyer: PAYER, terms: TERMS, signPayment: sign })).rejects.toThrow()
    expect(sign).not.toHaveBeenCalled()
    expect(api.hits).toHaveLength(1)
  })

  it('reads the fortune fee from env when no terms are given', async () => {
    setTermEnv()
    const api = fakeApi()
    const sign = signer()
    await payFortune({ apiUrl: API, fetch: api.fetch, buyer: PAYER, signPayment: sign })
    expect(sign).toHaveBeenCalledTimes(1)
  })

  it('refuses a fortune 402 above the env fee and sends nothing more', async () => {
    setTermEnv()
    const api = fakeApi({ amount: '999999999999999999' })
    const sign = signer()
    await expect(payFortune({ apiUrl: API, fetch: api.fetch, buyer: PAYER, signPayment: sign })).rejects.toThrow('exceeds expected fee')
    expect(sign).not.toHaveBeenCalled()
    expect(api.hits).toHaveLength(1)
  })
})

const TERM_KEYS = ['GHOST_ACCOUNT_ID', 'ENTRY_FEE_TINYBAR', 'FORTUNE_FEE_TINYBAR']
const savedTermEnv = new Map(TERM_KEYS.map((k) => [k, process.env[k]]))

function setTermEnv() {
  process.env.GHOST_ACCOUNT_ID = GHOST
  process.env.ENTRY_FEE_TINYBAR = FEE
  process.env.FORTUNE_FEE_TINYBAR = FEE
}

afterEach(() => {
  for (const k of TERM_KEYS) {
    const v = savedTermEnv.get(k)
    if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
})

describe('runPay', () => {
  function ctx(api: ReturnType<typeof fakeApi>, sign: Signer = signer()): Ctx {
    return {
      apiUrl: API,
      fetch: api.fetch,
      payer: PAYER,
      ghost: GHOST,
      network: 'hedera:testnet',
      entryTinybar: FEE,
      fortuneTinybar: FEE,
      signPayment: sign,
    }
  }

  it('prints usage and exits 1 without loading config', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const load = vi.fn(() => ctx(fakeApi()))
    expect(await runPay([], load)).toBe(1)
    expect(await runPay(['check', '1', 'LEFT'], load)).toBe(1)
    expect(load).not.toHaveBeenCalled()
    expect(String(error.mock.calls[0]?.[0])).toContain('pay check <roundId>')
  })

  it('prints three rows and exits 0 when every check passes', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await runPay(['check', 'r-1', 'UP'], () => ctx(fakeApi()))).toBe(0)
    const lines = log.mock.calls.map((c) => String(c[0]))
    expect(lines).toHaveLength(3)
    expect(lines.every((l) => l.startsWith('PASS'))).toBe(true)
  })

  it('exits 1 when a check row fails', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    expect(await runPay(['check', 'r-1', 'UP'], () => ctx(fakeApi({ payTo: '0.0.777' })))).toBe(1)
  })

  it('exits 1 and never signs when pick is offered a payTo other than the ghost account', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const sign = signer()
    expect(await runPay(['pick', 'r-1', 'UP'], () => ctx(fakeApi({ payTo: '0.0.777' }), sign))).toBe(1)
    expect(sign).not.toHaveBeenCalled()
  })

  it('prints the error and exits 1 when signing fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const failing = vi.fn(async () => {
      throw new Error('signer down')
    })
    expect(await runPay(['pick', 'r-1', 'UP'], () => ctx(fakeApi(), failing))).toBe(1)
    expect(error).toHaveBeenCalledWith('signer down')
  })

  it('names PAYER_PRIVATE_KEY and exits 1 when it is unset', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    const saved = process.env.PAYER_PRIVATE_KEY
    delete process.env.PAYER_PRIVATE_KEY
    try {
      expect(await runPay(['check', '1', 'UP'], liveCtx)).toBe(1)
      expect(String(error.mock.calls[0]?.[0])).toContain('PAYER_PRIVATE_KEY')
    } finally {
      if (saved !== undefined) process.env.PAYER_PRIVATE_KEY = saved
    }
  })
})

describe('liveCtx', () => {
  const keys = ['PAYER_PRIVATE_KEY', 'PAYER_ACCOUNT_ID', 'GHOST_ACCOUNT_ID', 'ENTRY_FEE_TINYBAR', 'FORTUNE_FEE_TINYBAR']
  const saved = new Map(keys.map((k) => [k, process.env[k]]))

  afterEach(() => {
    for (const k of keys) {
      const v = saved.get(k)
      if (v === undefined) delete process.env[k]
      else process.env[k] = v
    }
  })

  function setEnv() {
    process.env.PAYER_PRIVATE_KEY = PrivateKey.generateECDSA().toStringDer()
    process.env.PAYER_ACCOUNT_ID = PAYER
    process.env.GHOST_ACCOUNT_ID = GHOST
    process.env.ENTRY_FEE_TINYBAR = FEE
    process.env.FORTUNE_FEE_TINYBAR = '100000000'
  }

  it('reads the payee and fees from env and signs with the payer key', async () => {
    setEnv()
    const ctx = liveCtx()
    expect(ctx).toMatchObject({ payer: PAYER, ghost: GHOST, network: 'hedera:testnet', entryTinybar: FEE, fortuneTinybar: '100000000' })
    const header = await ctx.signPayment(REQ, TERMS)
    expect(JSON.parse(Buffer.from(header, 'base64').toString()).payload.transaction).toEqual(expect.any(String))
  })

  it('names ENTRY_FEE_TINYBAR when it is unset', () => {
    setEnv()
    delete process.env.ENTRY_FEE_TINYBAR
    expect(() => liveCtx()).toThrow('ENTRY_FEE_TINYBAR')
  })
})

describe('payerSigner', () => {
  const key = PrivateKey.generateECDSA()
  const signer = payerSigner({ payer: PAYER, key: key.toStringDer() })

  function decode(header: string) {
    const payload = JSON.parse(Buffer.from(header, 'base64').toString())
    const tx = Transaction.fromBytes(Buffer.from(payload.payload.transaction, 'base64')) as TransferTransaction
    const legs = tx.hbarTransfersList.map((t) => [t.accountId.toString(), t.amount.toTinybars().toString()])
    return { payload, tx, legs }
  }

  it('signs a transfer of exactly the 402 amount from payer to payTo, fee payer as transaction account', async () => {
    const { payload, tx, legs } = decode(await signer(REQ, TERMS))
    expect(payload).toMatchObject({ x402Version: 2, resource: RESOURCE, accepted: { payTo: GHOST, amount: FEE, asset: '0.0.0' } })
    expect(tx.transactionId?.accountId?.toString()).toBe(FEE_PAYER)
    expect(key.publicKey.verifyTransaction(tx)).toBe(true)
    expect(PrivateKey.generateECDSA().publicKey.verifyTransaction(tx)).toBe(false)
    expect(legs).toHaveLength(2)
    expect(legs).toEqual(
      expect.arrayContaining([
        [PAYER, `-${FEE}`],
        [GHOST, FEE],
      ]),
    )
  })

  it.each([
    ['payTo differs from the 402 requirement and the ghost account', { ...REQ, payTo: '0.0.777' }, 'payTo 0.0.777 differs'],
    ['network differs from the expected one', { ...REQ, network: 'hedera:mainnet' }, 'network hedera:mainnet, expected'],
    ['asset is not HBAR', { ...REQ, asset: '0.0.999' }, 'asset 0.0.999, expected 0.0.0'],
    ['amount exceeds the expected fee', { ...REQ, amount: '50000001' }, 'exceeds expected fee'],
    ['fee payer is the payer', { ...REQ, extra: { feePayer: PAYER } }, 'cannot be the payer'],
    ['fee payer is not an account id', { ...REQ, extra: { feePayer: 'facilitator' } }, 'cannot be the payer'],
    ['amount is zero', { ...REQ, amount: '0' }, 'not a positive tinybar count'],
  ])('never signs when %s', async (_label, req, message) => {
    await expect(signer(req, TERMS)).rejects.toThrow(message)
  })

  it('never signs for a payer that is also the payTo', async () => {
    const same = payerSigner({ payer: GHOST, key: key.toStringDer() })
    await expect(same({ ...REQ, payTo: GHOST }, { ...TERMS, ghost: GHOST })).rejects.toThrow('payTo is the payer account')
  })

  it('refuses a raw hex key, which the SDK can read as the wrong key type', () => {
    expect(() => payerSigner({ payer: PAYER, key: key.toStringRaw() })).toThrow('payer key is raw hex')
  })

  it('closes the client it creates, so the process can exit', async () => {
    const close = vi.spyOn(Client.prototype, 'close')
    await signer(REQ, TERMS)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('leaves a client it was given open', async () => {
    const client = Client.forTestnet()
    const close = vi.spyOn(client, 'close')
    await payerSigner({ payer: PAYER, key: key.toStringDer(), client })(REQ, TERMS)
    expect(close).not.toHaveBeenCalled()
    await client.close()
  })
})

describe('quotePick', () => {
  const quoteArgs = { apiUrl: API, roundId: 'r-1', choice: 'UP' as const, player: PAYER, terms: TERMS }

  it('returns the requirements of a 402 without paying', async () => {
    const fake = fakeApi()
    const req = await quotePick({ ...quoteArgs, fetch: fake.fetch })
    expect(req).toMatchObject({ payTo: GHOST, amount: FEE, asset: '0.0.0' })
    expect(fake.hits).toHaveLength(1)
    expect(fake.hits[0]?.header).toBeUndefined()
  })

  it.each([
    ['the API answers 200', () => json(200, { pick: {} })],
    ['the 402 names another payee', () => json(402, { x402Version: 2, resource: RESOURCE, accepts: [{ ...ACCEPT, payTo: '0.0.777' }] })],
  ])('refuses when %s', async (_label, answer) => {
    const fetch = (async () => answer()) as unknown as typeof globalThis.fetch
    await expect(quotePick({ ...quoteArgs, fetch })).rejects.toThrow(/expected 402|payTo 0.0.777 differs/)
  })
})
