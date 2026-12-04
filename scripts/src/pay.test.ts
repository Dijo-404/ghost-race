import { afterEach, describe, expect, it, vi } from 'vitest'
import { liveCtx, parseRequirements, payCheck, payFortune, payPick, runPay, type Ctx, type Signer, type Terms } from './pay.js'

const GHOST = '0.0.900'
const PAYER = '0.0.123456'
const API = 'http://api.test'
const FEE = '50000000'
const TERMS: Terms = { ghost: GHOST, network: 'hedera-testnet', maxTinybar: FEE }
const RESOURCE = 'http://api.test/api/rounds/r-1/pick'
const REQ = { x402Version: 1, scheme: 'exact', network: 'hedera-testnet', asset: 'HBAR', payTo: GHOST, maxAmountRequired: FEE, resource: RESOURCE, maxTimeoutSeconds: 60 }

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
    const header = headers['X-PAYMENT']
    hits.push({ path, header, body: JSON.parse(String(init?.body)) })
    if (header === undefined) {
      if (over.accepts !== undefined) return json(402, { x402Version: 1, accepts: over.accepts })
      return json(402, {
        x402Version: 1,
        error: 'payment required',
        accepts: [
          {
            scheme: 'exact',
            network: over.network ?? 'hedera-testnet',
            asset: over.asset ?? 'HBAR',
            payTo: over.payTo ?? GHOST,
            maxAmountRequired: over.amount ?? FEE,
            resource: RESOURCE,
            maxTimeoutSeconds: 60,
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
  it('keeps every accepts[0] field and adds x402Version', () => {
    const extra = { name: 'Blocky' }
    expect(parseRequirements({ x402Version: 1, accepts: [{ ...REQ, x402Version: undefined, extra }] })).toEqual({ ...REQ, extra })
  })

  it('rejects a 402 body without accepts', () => {
    expect(() => parseRequirements({ x402Version: 1 })).toThrow('no usable accepts[0]')
  })

  it('rejects a non-numeric amount', () => {
    expect(() => parseRequirements({ x402Version: 1, accepts: [{ ...REQ, maxAmountRequired: '5.5' }] })).toThrow('no usable accepts[0]')
  })

  it.each(['resource', 'scheme', 'maxTimeoutSeconds'])('rejects accepts[0] without %s', (field) => {
    const entry: Record<string, unknown> = { ...REQ }
    delete entry[field]
    expect(() => parseRequirements({ x402Version: 1, accepts: [entry] })).toThrow('no usable accepts[0]')
  })

  it('rejects a 402 body without x402Version', () => {
    expect(() => parseRequirements({ accepts: [REQ] })).toThrow('no usable accepts[0]')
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
    expect(sign.mock.calls[0]?.[0]).toEqual({ ...REQ, x402Version: 1 })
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
    expect(rows[0]?.detail).toContain('expected HBAR')
  })

  it('fails the row and never pays for a network other than expected', async () => {
    const api = fakeApi({ network: 'hedera-mainnet' })
    const sign = signer()
    const rows = await payCheck({ apiUrl: API, fetch: api.fetch, roundId: 'r-1', choice: 'UP', player: PAYER, terms: TERMS, signPayment: sign })
    expect(rows[0]?.pass).toBe(false)
    expect(rows[0]?.detail).toContain('expected hedera-testnet')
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
      network: 'hedera-testnet',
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
    process.env.PAYER_PRIVATE_KEY = 'key'
    process.env.PAYER_ACCOUNT_ID = PAYER
    process.env.GHOST_ACCOUNT_ID = GHOST
    process.env.ENTRY_FEE_TINYBAR = FEE
    process.env.FORTUNE_FEE_TINYBAR = '100000000'
  }

  it('reads the payee and fees from env and never signs', async () => {
    setEnv()
    const ctx = liveCtx()
    expect(ctx).toMatchObject({ payer: PAYER, ghost: GHOST, network: 'hedera-testnet', entryTinybar: FEE, fortuneTinybar: '100000000' })
    await expect(ctx.signPayment({ ...REQ, x402Version: 1 })).rejects.toThrow('not wired')
  })

  it('names ENTRY_FEE_TINYBAR when it is unset', () => {
    setEnv()
    delete process.env.ENTRY_FEE_TINYBAR
    expect(() => liveCtx()).toThrow('ENTRY_FEE_TINYBAR')
  })
})
