import type { Address, Hex } from 'viem'
import { describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import type { Context } from './ctx.js'
import { createSwapRouter } from './internal/swap.js'
import { createServer } from './server.js'
import { executeSwap, type Receipt, type SwapDeps } from './swap.js'
import { UniswapError } from './uniswap.js'

const WALLET = '0x1111111111111111111111111111111111111111' as Address
const WETH = '0x2222222222222222222222222222222222222222' as Address
const TO = '0x3333333333333333333333333333333333333333' as Address
const HASH = ('0x' + 'ab'.repeat(32)) as Hex
const APPROVE_HASH = ('0x' + 'cd'.repeat(32)) as Hex
const ROUND = 'r-2026-12-05T10:05Z'
const SIZE = 5

function silent() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function quoteFor(chainId = 11155111, raw: Record<string, unknown> = {}) {
  return {
    quoteId: 'q-1',
    chainId,
    amountIn: '1',
    amountOut: '2',
    requestedAt: '2026-12-05T10:00:00Z',
    raw: { quote: { quoteId: 'q-1' }, ...raw },
  }
}

function makeDeps(over: Partial<SwapDeps> = {}) {
  const deps: SwapDeps = {
    uniswap: {
      quote: vi.fn(async () => quoteFor()),
      checkApproval: vi.fn(async () => ({ approval: null })),
      swap: vi.fn(async () => ({ swap: { to: TO, data: '0xdead', value: '0' } })),
    },
    wallet: {
      address: WALLET,
      sendTransaction: vi.fn(async () => HASH),
      signTypedData: vi.fn(async () => ('0x' + '11'.repeat(65)) as Hex),
    },
    waitForReceipt: vi.fn(async (): Promise<Receipt> => ({ status: 'success', gasUsed: 100_000n, effectiveGasPrice: 2n })),
    chainId: 11155111,
    weth: WETH,
    latestPriceUsd: () => 3000,
    enforce: vi.fn(async () => ({ allow: true as const })),
    addDailySpend: vi.fn(async () => {}),
    recordVeto: vi.fn(async () => {}),
    recordGas: vi.fn(async () => {}),
    log: silent(),
    ...over,
  }
  return deps
}

const REQ = { roundId: ROUND, dir: 'DOWN' as const, sizeUsd: SIZE, maxSlipBps: 50 }

describe('executeSwap', () => {
  it('returns flat_no_trade for FLAT with zero external calls', async () => {
    const deps = makeDeps()
    const out = await executeSwap(deps, { ...REQ, dir: 'FLAT' })
    expect(out).toEqual({ swapTx: null, error: 'flat_no_trade', vetoed: false })
    expect(deps.uniswap.checkApproval).not.toHaveBeenCalled()
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it.each(['paused', 'over_swap_cap', 'over_daily_cap'] as const)(
    'vetoes %s without any send and records the veto',
    async (reason) => {
      const deps = makeDeps({ enforce: vi.fn(async () => ({ allow: false as const, reason })) })
      const out = await executeSwap(deps, REQ)
      expect(out).toEqual({ swapTx: null, error: reason, vetoed: true })
      expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
      expect(deps.uniswap.quote).not.toHaveBeenCalled()
      expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
      expect(deps.addDailySpend).not.toHaveBeenCalled()
    },
  )

  it('returns no_route without a send when the quote has no route', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('NO_ROUTE', 'HTTP 404'))
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'no_route', vetoed: false })
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('returns quote_failed for other quote errors', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('UPSTREAM', 'HTTP 503'))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('returns chain_mismatch when the quote is for another chain', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor(1))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'chain_mismatch', vetoed: false })
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('reports reverted with null hash, raises spend once and records gas once', async () => {
    const deps = makeDeps({
      waitForReceipt: vi.fn(async (): Promise<Receipt> => ({ status: 'reverted', gasUsed: 100_000n, effectiveGasPrice: 2n })),
    })
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'reverted', vetoed: false })
    expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
    expect(deps.addDailySpend).toHaveBeenCalledWith(SIZE)
    expect(deps.recordGas).toHaveBeenCalledTimes(1)
    expect(deps.recordGas).toHaveBeenCalledWith({ roundId: ROUND, amountWei: '200000', tx: HASH })
  })

  it('returns the sent hash on success with one spend and one gas record', async () => {
    const deps = makeDeps()
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: HASH, error: null, vetoed: false })
    expect(deps.wallet.sendTransaction).toHaveBeenCalledTimes(1)
    expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
    expect(deps.recordGas).toHaveBeenCalledTimes(1)
  })

  it('keeps the hash and reports unknown outcome when the receipt wait throws after broadcast', async () => {
    const deps = makeDeps({ waitForReceipt: vi.fn(async () => Promise.reject(new Error('rpc timeout'))) })
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: HASH, error: 'swap_outcome_unknown', vetoed: false })
    expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
    expect(deps.recordGas).not.toHaveBeenCalled()
  })

  it('sends the approval first and stops with approval_failed when it reverts', async () => {
    const deps = makeDeps({
      waitForReceipt: vi.fn(async (): Promise<Receipt> => ({ status: 'reverted', gasUsed: 50_000n, effectiveGasPrice: 1n })),
    })
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({
      approval: { to: TO, data: '0xa9059cbb', value: '0' },
    })
    vi.mocked(deps.wallet.sendTransaction).mockResolvedValueOnce(APPROVE_HASH)
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendTransaction).toHaveBeenCalledTimes(1)
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
  })

  it('returns approval_failed without a send when checkApproval throws', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockRejectedValueOnce(new Error('boom'))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('signs permit data and passes the signature to swap', async () => {
    const permitData = {
      domain: { name: 'Permit2', chainId: 11155111 },
      types: {
        EIP712Domain: [{ name: 'name', type: 'string' }],
        PermitDetails: [{ name: 'token', type: 'address' }],
        PermitSingle: [{ name: 'details', type: 'PermitDetails' }],
      },
      values: { details: { token: WETH } },
    }
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor(11155111, { permitData }))
    const out = await executeSwap(deps, REQ)
    expect(out.swapTx).toBe(HASH)
    expect(deps.wallet.signTypedData).toHaveBeenCalledWith({
      domain: permitData.domain,
      types: permitData.types,
      primaryType: 'PermitSingle',
      message: permitData.values,
    })
    expect(deps.uniswap.swap).toHaveBeenCalledWith(
      expect.objectContaining({ signature: '0x' + '11'.repeat(65), permitData }),
    )
  })

  it('returns sign_failed and never sends when signing throws', async () => {
    const permitData = {
      domain: {},
      types: { Permit: [{ name: 'a', type: 'uint256' }] },
      values: {},
    }
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        sendTransaction: vi.fn(async () => HASH),
        signTypedData: vi.fn(async () => Promise.reject(new Error('user rejected'))),
      },
    })
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor(11155111, { permitData }))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('returns sign_failed with no spend when the send is rejected before broadcast', async () => {
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        sendTransaction: vi.fn(async () => Promise.reject(new Error('nonce too low'))),
        signTypedData: vi.fn(),
      },
    })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.addDailySpend).not.toHaveBeenCalled()
  })

  it('returns sign_failed and sends nothing when the guard check throws', async () => {
    const deps = makeDeps({ enforce: vi.fn(async () => Promise.reject(new Error('db down'))) })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.wallet.sendTransaction).not.toHaveBeenCalled()
  })

  it('returns quote_failed and never quotes when no fresh price is known', async () => {
    const deps = makeDeps({ latestPriceUsd: () => null })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
  })

  it('still returns the swap result when the gas ledger write fails', async () => {
    const log = silent()
    const deps = makeDeps({ recordGas: vi.fn(async () => Promise.reject(new Error('hcs down'))), log })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: HASH, error: null, vetoed: false })
    expect(log.error).toHaveBeenCalledWith('ledger write failed', expect.objectContaining({ label: 'gas' }))
  })
})

describe('POST /internal/swap', () => {
  const ctx = { config: { INTERNAL_TOKEN: 'secret', QUOTE_CHAIN_ID: 1 }, log: silent() } as unknown as Context
  const app = (deps: SwapDeps) => createServer(ctx, [createSwapRouter(() => deps)])
  const send = (deps: SwapDeps, body: object) =>
    request(app(deps)).post('/internal/swap').set('x-internal-token', 'secret').send(body)

  it('rejects maxSlipBps above 100 with 400 and never reaches the swap', async () => {
    const deps = makeDeps()
    const res = await send(deps, { ...REQ, maxSlipBps: 101 })
    expect(res.status).toBe(400)
    expect(res.body.error.code).toBe('BAD_REQUEST')
    expect(deps.enforce).not.toHaveBeenCalled()
  })

  it('rejects a roundId without the r- prefix and an unknown dir', async () => {
    const deps = makeDeps()
    expect((await send(deps, { ...REQ, roundId: 'x-1' })).status).toBe(400)
    expect((await send(deps, { ...REQ, dir: 'SIDEWAYS' })).status).toBe(400)
    expect(deps.enforce).not.toHaveBeenCalled()
  })

  it('rejects a missing x-internal-token with 401', async () => {
    const res = await request(app(makeDeps())).post('/internal/swap').send(REQ)
    expect(res.status).toBe(401)
  })

  it('answers 200 with the executor result', async () => {
    const res = await send(makeDeps(), REQ)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ swapTx: HASH, error: null, vetoed: false })
  })

  it('never answers 500 when the Uniswap client throws a non-Uniswap error', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new TypeError('socket hang up'))
    const res = await send(deps, REQ)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
  })

  it('answers 200 sign_failed when the wallet cannot be built', async () => {
    const res = await request(createServer(ctx, [createSwapRouter(() => { throw new Error('bad key') })]))
      .post('/internal/swap')
      .set('x-internal-token', 'secret')
      .send(REQ)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
  })
})
