import { describe, expect, it } from 'vitest'
import { createFakeHcs } from './hcs.js'
import { recordEntryRevenue, recordFortuneRevenue, recordGas, recordVeto } from './ledger.js'
import { verifyPayment, type PaymentExpect } from './payments.js'

const MIRROR = 'https://testnet.mirrornode.hedera.com'
const PLAYER = '0.0.123456'
const GHOST = '0.0.7001'
const TX = '0.0.123456@1764929110.000000001'
const MIRROR_TX = '0.0.123456-1764929110-000000001'
const START = new Date(1764929100000)
const END = new Date(1764929160000)
const EXPECT: PaymentExpect = { payee: GHOST, amountTinybar: '50000000', windowStart: START, windowEnd: END }

type Transfer = { account: string; amount: number | string }

function transfers(over: Transfer[] = []): Transfer[] {
  return [
    { account: PLAYER, amount: -50000000 },
    { account: GHOST, amount: 50000000 },
    { account: '0.0.3', amount: 12345 },
    { account: '0.0.98', amount: 678 },
    ...over,
  ]
}

function txBody(over: Partial<{ result: string; consensus: string; transfers: Transfer[] }> = {}) {
  return {
    transactions: [
      {
        transaction_id: MIRROR_TX,
        consensus_timestamp: over.consensus ?? '1764929110.000000001',
        result: over.result ?? 'SUCCESS',
        transfers: over.transfers ?? transfers(),
      },
    ],
  }
}

function mirror(status: number, body?: unknown) {
  const urls: string[] = []
  const fetchFn = (async (input: string | URL | Request) => {
    urls.push(String(input))
    return new Response(body === undefined ? null : JSON.stringify(body), { status })
  }) as unknown as typeof fetch
  return { fetch: fetchFn, urls }
}

const verify = (txId: string, expect: PaymentExpect, body?: unknown, status = 200) => {
  const m = mirror(status, body)
  return { ...m, result: verifyPayment(txId, expect, { fetch: m.fetch, mirrorUrl: MIRROR }) }
}

describe('verifyPayment', () => {
  it('accepts a payment inside the window and reports the payer', async () => {
    const { result, urls } = verify(TX, EXPECT, txBody())
    expect(await result).toEqual({
      ok: true,
      payer: PLAYER,
      amountTinybar: '50000000',
      consensusTimestamp: '1764929110.000000001',
      inWindow: true,
    })
    expect(urls).toEqual([`${MIRROR}/api/v1/transactions/${MIRROR_TX}`])
  })

  it('marks a payment before the window start as outside the window but still ok', async () => {
    const { result } = verify(TX, { ...EXPECT, windowStart: new Date(1764929110001) }, txBody())
    expect(await result).toMatchObject({ ok: true, inWindow: false })
  })

  it('marks a payment exactly at the window end as outside the window', async () => {
    const { result } = verify(
      TX,
      { ...EXPECT, windowEnd: new Date(1764929110000) },
      txBody({ consensus: '1764929110.000000000' }),
    )
    expect(await result).toMatchObject({ ok: true, inWindow: false })
  })

  it('accepts a payment exactly at the window start', async () => {
    const { result } = verify(TX, { ...EXPECT, windowStart: new Date(1764929110000) }, txBody({ consensus: '1764929110.000000000' }))
    expect(await result).toMatchObject({ ok: true, inWindow: true })
  })

  it('returns not_found on a 404 from the mirror', async () => {
    expect(await verify(TX, EXPECT, undefined, 404).result).toEqual({ ok: false, reason: 'not_found' })
  })

  it('returns not_success when the result is not SUCCESS', async () => {
    expect(await verify(TX, EXPECT, txBody({ result: 'FAILED' })).result).toEqual({ ok: false, reason: 'not_success' })
  })

  it('returns wrong_payee when nothing reached the ghost account', async () => {
    const body = txBody({ transfers: [{ account: PLAYER, amount: -50000000 }, { account: '0.0.9999', amount: 50000000 }] })
    expect(await verify(TX, EXPECT, body).result).toEqual({ ok: false, reason: 'wrong_payee' })
  })

  it('returns wrong_amount when the ghost received one tinybar less', async () => {
    const body = txBody({ transfers: [{ account: PLAYER, amount: -49999999 }, { account: GHOST, amount: 49999999 }] })
    expect(await verify(TX, EXPECT, body).result).toEqual({ ok: false, reason: 'wrong_amount' })
  })

  it('returns wrong_amount when the ghost received one tinybar more', async () => {
    const body = txBody({ transfers: [{ account: PLAYER, amount: -50000001 }, { account: GHOST, amount: 50000001 }] })
    expect(await verify(TX, EXPECT, body).result).toEqual({ ok: false, reason: 'wrong_amount' })
  })

  it('returns malformed_id without fetching for a bad transaction ID', async () => {
    const { result, urls } = verify('0.0.1@x', EXPECT, txBody())
    expect(await result).toEqual({ ok: false, reason: 'malformed_id' })
    expect(urls).toEqual([])
  })

  it('requests the dashed REST path for a message-form transaction ID', async () => {
    const { result, urls } = verify('0.0.5@1700000000.000000001', EXPECT, txBody())
    await result
    expect(urls).toEqual([`${MIRROR}/api/v1/transactions/0.0.5-1700000000-000000001`])
  })

  it('keeps the payer when the node and fee transfers are present', async () => {
    const body = txBody({
      transfers: [
        { account: '0.0.3', amount: 12345 },
        { account: '0.0.98', amount: 678 },
        { account: GHOST, amount: 50000000 },
        { account: PLAYER, amount: -50000000 },
      ],
    })
    expect(await verify(TX, EXPECT, body).result).toMatchObject({ ok: true, payer: PLAYER })
  })

  it('accepts a payer whose debit is netted with the transaction fee', async () => {
    const body = txBody({
      transfers: [
        { account: PLAYER, amount: -50086000 },
        { account: GHOST, amount: 50000000 },
        { account: '0.0.3', amount: 12345 },
        { account: '0.0.98', amount: 678 },
        { account: '0.0.800', amount: 72977 },
      ],
    })
    expect(await verify(TX, EXPECT, body).result).toMatchObject({ ok: true, payer: PLAYER, amountTinybar: '50000000' })
  })

  it('takes the payer from the player when a facilitator pays the fee', async () => {
    const FACILITATOR = '0.0.9001'
    const body = txBody({
      transfers: [
        { account: PLAYER, amount: -50000000 },
        { account: FACILITATOR, amount: -86000 },
        { account: GHOST, amount: 50000000 },
        { account: '0.0.3', amount: 12345 },
        { account: '0.0.98', amount: 678 },
        { account: '0.0.800', amount: 72977 },
      ],
    })
    const txId = `${FACILITATOR}@1764929110.000000001`
    expect(await verify(txId, EXPECT, body).result).toMatchObject({ ok: true, payer: PLAYER })
  })

  it('returns not_found when the mirror lists no transaction', async () => {
    expect(await verify(TX, EXPECT, { transactions: [] }).result).toEqual({ ok: false, reason: 'not_found' })
  })

  it('returns not_success for INSUFFICIENT_PAYER_BALANCE', async () => {
    expect(await verify(TX, EXPECT, txBody({ result: 'INSUFFICIENT_PAYER_BALANCE' })).result).toEqual({
      ok: false,
      reason: 'not_success',
    })
  })

  it('throws bad_response for a consensus timestamp with the wrong shape', async () => {
    await expect(verify(TX, EXPECT, txBody({ consensus: '1764929110' })).result).rejects.toMatchObject({ kind: 'bad_response' })
  })

  it('throws on a server error from the mirror', async () => {
    await expect(verify(TX, EXPECT, undefined, 500).result).rejects.toThrow(/500/)
  })

  it('throws on a network failure', async () => {
    const fetchFn = (async () => {
      throw new TypeError('fetch failed')
    }) as unknown as typeof fetch
    await expect(verifyPayment(TX, EXPECT, { fetch: fetchFn, mirrorUrl: MIRROR })).rejects.toThrow()
  })
})

describe('ledger builders', () => {
  it('records entry revenue as one tinybar revenue message', async () => {
    const hcs = createFakeHcs()
    await recordEntryRevenue(hcs, { amountTinybar: '50000000', payer: PLAYER, tx: TX, ref: 'r-2026-12-05T10:05Z' })
    expect(hcs.messages('ledger')).toEqual([
      {
        v: 1,
        type: 'ledger',
        kind: 'revenue',
        source: 'entry',
        amount: '50000000',
        unit: 'tinybar',
        payer: PLAYER,
        tx: TX,
        ref: 'r-2026-12-05T10:05Z',
      },
    ])
  })

  it('records fortune revenue with source fortune', async () => {
    const hcs = createFakeHcs()
    await recordFortuneRevenue(hcs, { amountTinybar: '100000000', payer: PLAYER, tx: TX, ref: 'f-1a2b3c4d' })
    expect(hcs.messages('ledger')[0]).toMatchObject({ kind: 'revenue', source: 'fortune', unit: 'tinybar' })
  })

  it('records gas as a wei cost with its ref', async () => {
    const hcs = createFakeHcs()
    await recordGas(hcs, { amountWei: '21000000000000000', tx: '0xabc', ref: 'r-2026-12-05T10:05Z' })
    expect(hcs.messages('ledger')).toEqual([
      {
        v: 1,
        type: 'ledger',
        kind: 'cost',
        source: 'gas',
        amount: '21000000000000000',
        unit: 'wei',
        tx: '0xabc',
        ref: 'r-2026-12-05T10:05Z',
      },
    ])
  })

  it('records a guardrail veto with its ref', async () => {
    const hcs = createFakeHcs()
    await recordVeto(hcs, { amountTinybar: '5000000000', ref: 'r-2026-12-05T10:05Z' })
    expect(hcs.messages('ledger')).toEqual([
      {
        v: 1,
        type: 'ledger',
        kind: 'veto',
        source: 'guardrail',
        amount: '5000000000',
        unit: 'tinybar',
        ref: 'r-2026-12-05T10:05Z',
      },
    ])
  })

  it('rejects a non-digit amount before publishing', async () => {
    const hcs = createFakeHcs()
    await expect(recordVeto(hcs, { amountTinybar: '5e9', ref: 'r-x' })).rejects.toThrow(TypeError)
    expect(hcs.messages('ledger')).toEqual([])
  })
})
