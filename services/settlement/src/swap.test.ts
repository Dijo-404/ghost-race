import { HttpRequestError, InsufficientFundsError, NonceTooLowError, custom, encodeFunctionData, erc20Abi, keccak256, maxUint256, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import type { Context } from './ctx.js'
import { createFakeHcs } from './hcs.js'
import { buildWallet, createSwapRouter, executorClient, referencePrice, vetoRecorder } from './internal/swap.js'
import { createRing } from './prices.js'
import { createServer } from './server.js'
import { ROUTERS, executeSwap, type Receipt, type SwapDeps } from './swap.js'
import { UniswapError } from './uniswap.js'

const WALLET = '0x1111111111111111111111111111111111111111' as Address
const WETH = '0x2222222222222222222222222222222222222222' as Address
const USDC = '0x4444444444444444444444444444444444444444' as Address
const ROUTER = ROUTERS[11155111]!
const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3' as Address
const OTHER = '0x3333333333333333333333333333333333333333' as Address
const RAW = ('0x02' + 'ee'.repeat(40)) as Hex
const HASH = keccak256(RAW)
const KEY = ('0x' + '42'.repeat(32)) as Hex
const ROUND = 'r-2026-12-05T10:05Z'
const SIZE = 5
const BUDGET = 40_000
const CAP = 1_005_000_000_000_000n // 5 USDC at 5000 with 50 bps above

function silent() {
  return { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
}

function quoteFor(chainId = 11155111, raw: Record<string, unknown> = {}) {
  return {
    quoteId: 'q-1',
    chainId,
    amountIn: '1',
    amountOut: '5000000',
    requestedAt: '2026-12-05T10:00:00Z',
    raw: { quote: { quoteId: 'q-1', slippage: 0.5 }, ...raw },
  }
}

const approveData = (spender: Address, amount: bigint) =>
  encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [spender, amount] })
const approvalTx = { to: WETH, data: approveData(PERMIT2, 10n ** 15n), value: '0' }

// Constant-price pool: amountOut in USDC units for the WETH amountIn at `price` whole USDC per WETH.
const pool = (price: bigint) => async (req: { amountIn: string; slippageTolerance?: number }) => ({
  ...quoteFor(),
  amountIn: req.amountIn,
  amountOut: ((BigInt(req.amountIn) * price * 1_000_000n) / 10n ** 18n).toString(),
  raw: { quote: { quoteId: 'q-1', slippage: req.slippageTolerance } },
})
// Constant-price pool for UP: WETH out for a USDC amountIn at `price` whole USDC per WETH.
const poolUp = (price: bigint) => async (req: { amountIn: string; slippageTolerance?: number }) => ({
  ...quoteFor(),
  amountIn: req.amountIn,
  amountOut: ((BigInt(req.amountIn) * 10n ** 12n) / price).toString(),
  raw: { quote: { quoteId: 'q-1', slippage: req.slippageTolerance } },
})
// now() is 0 in makeDeps, so expiration 120 is two minutes away and inside the 300 s limit.
const permitFor = (details: Record<string, unknown> = {}, spender: Address = ROUTER) => ({
  domain: { name: 'Permit2', chainId: 11155111, verifyingContract: PERMIT2 },
  types: {
    EIP712Domain: [{ name: 'name', type: 'string' }],
    PermitDetails: [{ name: 'token', type: 'address' }],
    PermitSingle: [{ name: 'details', type: 'PermitDetails' }],
  },
  values: { details: { token: WETH, amount: '1000000000000000', expiration: 120, nonce: 0, ...details }, spender, sigDeadline: 120 },
})
const swapTx = { to: ROUTER, data: '0xdead', value: '0' }

function makeDeps(over: Partial<SwapDeps> = {}) {
  const deps: SwapDeps = {
    uniswap: {
      quote: vi.fn(async () => quoteFor()),
      checkApproval: vi.fn(async () => ({ approval: null })),
      swap: vi.fn(async () => ({ swap: swapTx })),
    },
    wallet: {
      address: WALLET,
      signTransaction: vi.fn(async () => RAW),
      sendRawTransaction: vi.fn(async () => HASH),
      signTypedData: vi.fn(async () => ('0x' + '11'.repeat(65)) as Hex),
    },
    waitForReceipt: vi.fn(async (): Promise<Receipt> => ({ status: 'success', gasUsed: 100_000n, effectiveGasPrice: 2n })),
    chainId: 11155111,
    weth: WETH,
    usdc: USDC,
    now: () => 0,
    referencePrice: () => '5000',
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
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it.each(['paused', 'over_swap_cap', 'over_daily_cap'] as const)(
    'vetoes %s without any send and records the veto',
    async (reason) => {
      const deps = makeDeps({ enforce: vi.fn(async () => ({ allow: false as const, reason })) })
      const out = await executeSwap(deps, REQ)
      expect(out).toEqual({ swapTx: null, error: reason, vetoed: true })
      expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
      expect(deps.uniswap.quote).not.toHaveBeenCalled()
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
      expect(deps.addDailySpend).not.toHaveBeenCalled()
    },
  )

  it('still vetoes UP when a guardrail breaches', async () => {
    const deps = makeDeps({ enforce: vi.fn(async () => ({ allow: false as const, reason: 'paused' as const })) })
    expect(await executeSwap(deps, { ...REQ, dir: 'UP' })).toEqual({ swapTx: null, error: 'paused', vetoed: true })
  })

  it('returns no_route without a send when the quote has no route', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('NO_ROUTE', 'HTTP 404'))
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'no_route', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('returns quote_failed for other quote errors', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('UPSTREAM', 'HTTP 503'))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('returns chain_mismatch when the quote is for another chain', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor(1))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'chain_mismatch', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('never sends a swap built for another signer', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.swap).mockResolvedValueOnce({ swap: { ...swapTx, from: OTHER } })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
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
    expect(deps.wallet.sendRawTransaction).toHaveBeenCalledTimes(1)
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

  it('gives the receipt wait the remaining budget, so a slow receipt returns the hash in time', async () => {
    const deps = makeDeps({ waitForReceipt: vi.fn(async (): Promise<Receipt> => Promise.reject(new Error('receipt timeout'))) })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: HASH, error: 'swap_outcome_unknown', vetoed: false })
    expect(deps.waitForReceipt).toHaveBeenCalledWith(HASH, BUDGET)
  })

  it('sends the approval first and stops with approval_failed when it reverts', async () => {
    const deps = makeDeps({
      waitForReceipt: vi.fn(async (): Promise<Receipt> => ({ status: 'reverted', gasUsed: 50_000n, effectiveGasPrice: 1n })),
    })
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: approvalTx })
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).toHaveBeenCalledTimes(1)
    expect(deps.uniswap.quote).toHaveBeenCalledTimes(1)
  })

  it('never reports the approval hash when the approval receipt throws', async () => {
    const deps = makeDeps({
      waitForReceipt: vi.fn(async () => Promise.reject(new Error('rpc timeout'))),
    })
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: approvalTx })
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'swap_outcome_unknown', vetoed: false })
    expect(deps.uniswap.quote).toHaveBeenCalledTimes(1)
    expect(deps.wallet.sendRawTransaction).toHaveBeenCalledTimes(1)
  })

  it('returns approval_failed without a send when checkApproval throws', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockRejectedValueOnce(new Error('boom'))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it.each([
    ['ETH value', { ...approvalTx, value: '100' }],
    ['empty calldata', { ...approvalTx, data: '0x' }],
    ['another chain', { ...approvalTx, chainId: 1 }],
    ['a call that is not approve', { ...approvalTx, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [OTHER, maxUint256] }) }],
  ])('refuses an approval with %s and no send', async (_name, tx) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: tx })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it.each([
    ['another contract', { ...approvalTx, to: OTHER }, 'approval_token_mismatch'],
    ['an unknown spender', { ...approvalTx, data: approveData(OTHER, maxUint256) }, 'approval_spender_mismatch'],
    ['the router as spender', { ...approvalTx, data: approveData(ROUTER, maxUint256) }, 'approval_spender_mismatch'],
  ])('vetoes an API approval naming %s with no send and a ledger veto', async (_name, tx, reason) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: tx })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('never broadcasts the API maxUint256 approval and sends its own approve(Permit2, amountIn)', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: { ...approvalTx, data: approveData(PERMIT2, maxUint256) } })
    expect(await executeSwap(deps, REQ)).toMatchObject({ swapTx: HASH, vetoed: false })
    const [approve] = vi.mocked(deps.wallet.signTransaction).mock.calls[0]!
    expect(approve).toEqual({ to: WETH, data: approveData(PERMIT2, 10n ** 15n), value: 0n })
    expect(approve.data.slice(0, 10)).toBe('0x095ea7b3')
    expect(approve.data).not.toContain(maxUint256.toString(16))
    expect(deps.wallet.signTransaction).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['another contract', { ...swapTx, to: OTHER }],
    ['ETH value', { ...swapTx, value: '1000' }],
    ['empty calldata', { ...swapTx, data: '0x' }],
    ['another chain', { ...swapTx, chainId: 1 }],
  ])('refuses a swap to %s with no send and no spend', async (_name, tx) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.swap).mockResolvedValueOnce({ swap: tx })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    expect(deps.addDailySpend).not.toHaveBeenCalled()
  })

  it.each([
    ['slippage missing', quoteFor(11155111, {}), { quote: { quoteId: 'q-1' } }],
    ['slippage above the cap', quoteFor(), { quote: { quoteId: 'q-1', slippage: 0.6 } }],
  ])('vetoes a quote with %s without any send', async (_name, quote, raw) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor()).mockResolvedValueOnce({ ...quote, raw: { ...quote.raw, ...raw } })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'slippage_too_high', vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason: 'slippage_too_high', sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('accepts slippage equal to maxSlipBps / 100', async () => {
    const deps = makeDeps()
    expect((await executeSwap(deps, { ...REQ, maxSlipBps: 50 })).swapTx).toBe(HASH)
  })

  it('asks the quote for the slippage tolerance in percent', async () => {
    const deps = makeDeps()
    await executeSwap(deps, REQ)
    expect(deps.uniswap.quote).toHaveBeenCalledWith(expect.objectContaining({ slippageTolerance: 0.5 }), { priority: 'score' })
  })

  it('vetoes a quote whose output is below the plan floor, and accepts one at the floor with zero tolerance', async () => {
    const low = makeDeps()
    vi.mocked(low.uniswap.quote).mockResolvedValueOnce(quoteFor()).mockResolvedValueOnce({ ...quoteFor(), amountOut: '4974999' })
    expect(await executeSwap(low, REQ)).toEqual({ swapTx: null, error: 'slippage_too_high', vetoed: true })
    expect(low.wallet.sendRawTransaction).not.toHaveBeenCalled()

    const atFloor = makeDeps()
    vi.mocked(atFloor.uniswap.quote)
      .mockResolvedValueOnce(quoteFor())
      .mockResolvedValueOnce({ ...quoteFor(), amountOut: '4975000', raw: { quote: { quoteId: 'q-1', slippage: 0 } } })
      .mockResolvedValueOnce({ ...quoteFor(), amountOut: '4975000', raw: { quote: { quoteId: 'q-1', slippage: 0 } } })
    expect((await executeSwap(atFloor, REQ)).swapTx).toBe(HASH)
  })

  describe('rule 6 band and on-chain floor', () => {
    const quoted = (amountOut: string, slippage = 0.5) => ({ ...quoteFor(), amountOut, raw: { quote: { quoteId: 'q-1', slippage } } })
    // The spot probe answers first; the rest are the swap quote and any re-quote.
    const quotes = (deps: SwapDeps, ...rest: ReturnType<typeof quoted>[]) => {
      const quote = vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor())
      for (const q of rest) quote.mockResolvedValueOnce(q)
    }

    it.each([
      ['1% above the plan', '5050000'],
      ['1% below the plan', '4950000'],
      ['one unit above the upper edge', '5025001'],
    ])('vetoes a quote %s with no send and a slippage_too_high veto', async (_name, amountOut) => {
      const deps = makeDeps()
      quotes(deps, quoted(amountOut))
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'slippage_too_high', vetoed: true })
      expect(deps.recordVeto).toHaveBeenCalledWith({ reason: 'slippage_too_high', sizeUsd: SIZE, roundId: ROUND })
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
      expect(deps.addDailySpend).not.toHaveBeenCalled()
    })

    it.each([['inside the band', '5020000'], ['exactly on the upper edge', '5025000'], ['exactly at the plan', '5000000']])(
      'passes a quote %s',
      async (_name, amountOut) => {
        const deps = makeDeps()
        quotes(deps, quoted(amountOut))
        expect((await executeSwap(deps, REQ)).swapTx).toBe(HASH)
        expect(deps.uniswap.quote).toHaveBeenCalledTimes(2)
      },
    )

    it('sends the on-chain floor at least the plan floor when the quote sits below the plan', async () => {
      const deps = makeDeps()
      quotes(deps, quoted('4990000'), quoted('4990000', 0.3))
      expect((await executeSwap(deps, REQ)).swapTx).toBe(HASH)
      expect(deps.uniswap.quote).toHaveBeenNthCalledWith(3, expect.objectContaining({ slippageTolerance: 0.3 }), { priority: 'score' })
    })

    it('vetoes when the re-quoted floor falls below the plan floor', async () => {
      const deps = makeDeps()
      quotes(deps, quoted('4990000'), quoted('4985000', 0.3))
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'slippage_too_high', vetoed: true })
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    })

    it('sizes the WETH input from the spot probe price, not the mainnet ring price', async () => {
      const deps = makeDeps()
      vi.mocked(deps.uniswap.quote).mockResolvedValueOnce({ ...quoteFor(), amountOut: '46845000' })
      await executeSwap(deps, REQ)
      expect(deps.uniswap.quote).toHaveBeenNthCalledWith(1, expect.objectContaining({ amountIn: '1000000000000000' }), { priority: 'score' })
      expect(deps.uniswap.quote).toHaveBeenNthCalledWith(2, expect.objectContaining({ amountIn: '106734977051979' }), { priority: 'score' })
    })

    it('counts the spend at the USD size the quote returns, not the requested size', async () => {
      const deps = makeDeps()
      quotes(deps, quoted('4990000'), quoted('4990000', 0.3))
      await executeSwap(deps, REQ)
      expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
      expect(deps.addDailySpend).toHaveBeenCalledWith(4.99)
    })
  })

  describe('WETH input cap against the mainnet reference', () => {
    const sized = (price: bigint, over: Partial<SwapDeps> = {}) => {
      const deps = makeDeps(over)
      vi.mocked(deps.uniswap.quote).mockImplementation(pool(price))
      return deps
    }

    it('vetoes a manipulated pool at 10 USDC per WETH before any approval or signing', async () => {
      const deps = sized(10n)
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'price_below_reference', vetoed: true })
      expect(deps.recordVeto).toHaveBeenCalledWith({ reason: 'price_below_reference', sizeUsd: SIZE, roundId: ROUND })
      expect(deps.uniswap.checkApproval).not.toHaveBeenCalled()
      expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
      expect(deps.addDailySpend).not.toHaveBeenCalled()
    })

    it('vetoes a pool 1% cheaper than the reference', async () => {
      const deps = sized(4950n)
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'price_below_reference', vetoed: true })
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    })

    it('passes a Sepolia pool priced 30x above the mainnet reference, buying less WETH', async () => {
      const deps = sized(150_000n)
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: HASH, error: null, vetoed: false })
      expect(deps.recordVeto).not.toHaveBeenCalled()
      expect(deps.uniswap.quote).toHaveBeenNthCalledWith(2, expect.objectContaining({ amountIn: '33333333333333' }), { priority: 'score' })
    })

    it('accepts an input exactly at the cap and vetoes one unit above it', async () => {
      expect(await executeSwap(sized(5000n, { referencePrice: () => '5025' }), REQ)).toMatchObject({ swapTx: HASH, vetoed: false })
      const over = sized(5000n, { referencePrice: () => '5025.000000000001' })
      expect(await executeSwap(over, REQ)).toEqual({ swapTx: null, error: 'price_below_reference', vetoed: true })
      expect(over.wallet.sendRawTransaction).not.toHaveBeenCalled()
    })

    it.each([
      ['missing', null],
      ['zero', '0'],
      ['malformed', 'n/a'],
    ])('vetoes with no_reference_price when the reference is %s, before any quote', async (_name, price) => {
      const deps = makeDeps({ referencePrice: () => price })
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'no_reference_price', vetoed: true })
      expect(deps.recordVeto).toHaveBeenCalledWith({ reason: 'no_reference_price', sizeUsd: SIZE, roundId: ROUND })
      expect(deps.uniswap.quote).not.toHaveBeenCalled()
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    })

    it('vetoes when the probe passes but the final quote input is above the cap, before signing', async () => {
      const deps = makeDeps()
      const at = pool(5000n)
      vi.mocked(deps.uniswap.quote)
        .mockImplementationOnce(at)
        .mockImplementationOnce(async (req) => ({ ...(await at(req)), amountIn: (CAP + 1n).toString() }))
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'price_below_reference', vetoed: true })
      expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
      expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
      expect(deps.addDailySpend).not.toHaveBeenCalled()
    })

    it('ignores the API approval amount, even above the cap, and sends the capped approve(Permit2, amountIn)', async () => {
      const deps = sized(5000n)
      vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: { ...approvalTx, data: approveData(PERMIT2, CAP + 1n) } })
      expect(await executeSwap(deps, REQ)).toMatchObject({ swapTx: HASH, vetoed: false })
      expect(vi.mocked(deps.wallet.signTransaction).mock.calls[0]![0].data).toBe(approveData(PERMIT2, 10n ** 15n))
    })

    it('pins the Permit2 spender of our approval and the approve selector', async () => {
      const deps = sized(5000n)
      vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: approvalTx })
      await executeSwap(deps, REQ)
      const data = vi.mocked(deps.wallet.signTransaction).mock.calls[0]![0].data
      expect(data.slice(0, 10)).toBe('0x095ea7b3')
      expect(data.slice(10, 74)).toBe('0'.repeat(24) + '000000000022d473030f116ddee9f6b43ac78ba3')
    })
  })

  it('does not send the swap when the budget ran out during the approval', async () => {
    let t = 0
    const deps = makeDeps({
      now: () => t,
      waitForReceipt: vi.fn(async (): Promise<Receipt> => {
        t += BUDGET + 1
        return { status: 'success', gasUsed: 1n, effectiveGasPrice: 1n }
      }),
    })
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: approvalTx })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).toHaveBeenCalledTimes(1)
  })

  it('signs the canonical Permit2 PermitSingle built from the validated values', async () => {
    const permitData = permitFor()
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor()).mockResolvedValueOnce(quoteFor(11155111, { permitData }))
    const out = await executeSwap(deps, REQ)
    expect(out.swapTx).toBe(HASH)
    expect(deps.wallet.signTypedData).toHaveBeenCalledWith({
      domain: { name: 'Permit2', chainId: 11155111, verifyingContract: PERMIT2 },
      types: {
        PermitDetails: expect.arrayContaining([{ name: 'nonce', type: 'uint48' }]),
        PermitSingle: expect.arrayContaining([{ name: 'sigDeadline', type: 'uint256' }]),
      },
      primaryType: 'PermitSingle',
      message: {
        details: { token: WETH, amount: 10n ** 15n, expiration: 120n, nonce: 0n },
        spender: ROUTER,
        sigDeadline: 120n,
      },
    })
    expect(deps.uniswap.swap).toHaveBeenCalledWith(
      expect.objectContaining({ signature: '0x' + '11'.repeat(65), permitData }),
    )
  })

  it.each([
    ['a USDC domain', (p: ReturnType<typeof permitFor>) => ({ ...p, domain: { name: 'USD Coin', chainId: 11155111, verifyingContract: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' } }), 'permit_domain_mismatch'],
    ['another verifying contract', (p: ReturnType<typeof permitFor>) => ({ ...p, domain: { ...p.domain, verifyingContract: OTHER } }), 'permit_domain_mismatch'],
    ['another domain chain', (p: ReturnType<typeof permitFor>) => ({ ...p, domain: { ...p.domain, chainId: 1 } }), 'permit_domain_mismatch'],
    ['a decoy root type that is not PermitSingle', (p: ReturnType<typeof permitFor>) => ({ ...p, types: { ...p.types, TransferWithAuthorization: [{ name: 'from', type: 'address' }] } }), 'permit_invalid'],
    ['an extra field in values', (p: ReturnType<typeof permitFor>) => ({ ...p, values: { ...p.values, to: OTHER } }), 'permit_invalid'],
    ['an extra field in details', (p: ReturnType<typeof permitFor>) => ({ ...p, values: { ...p.values, details: { ...p.values.details, extra: 1 } } }), 'permit_invalid'],
    ['no nonce', (p: ReturnType<typeof permitFor>) => ({ ...p, values: { ...p.values, details: { token: WETH, amount: '1000000000000000', expiration: 120 } } }), 'permit_invalid'],
    ['a sigDeadline more than five minutes away', (p: ReturnType<typeof permitFor>) => ({ ...p, values: { ...p.values, sigDeadline: 301 } }), 'permit_expiry_too_far'],
  ])('vetoes permit data with %s before signing or sending', async (_name, mutate, reason) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote)
      .mockResolvedValueOnce(quoteFor())
      .mockResolvedValueOnce(quoteFor(11155111, { permitData: mutate(permitFor()) }))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.wallet.signTypedData).not.toHaveBeenCalled()
    expect(deps.uniswap.swap).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it.each([
    ['an amount above the cap', { amount: (CAP + 1n).toString() }, undefined, 'permit_over_cap'],
    ['an expiry more than five minutes away', { expiration: 301 }, undefined, 'permit_expiry_too_far'],
    ['another spender than the router', {}, OTHER, 'permit_spender_mismatch'],
    ['another token', { token: OTHER }, undefined, 'permit_token_mismatch'],
  ])('vetoes permit data with %s before signing or sending', async (_name, details, spender, reason) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote)
      .mockResolvedValueOnce(quoteFor())
      .mockResolvedValueOnce(quoteFor(11155111, { permitData: permitFor(details, spender) }))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.signTypedData).not.toHaveBeenCalled()
    expect(deps.uniswap.swap).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('vetoes permit data without the Permit2 fields', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote)
      .mockResolvedValueOnce(quoteFor())
      .mockResolvedValueOnce(quoteFor(11155111, { permitData: { domain: {}, types: {}, values: {} } }))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'permit_invalid', vetoed: true })
    expect(deps.wallet.signTypedData).not.toHaveBeenCalled()
  })

  it('accepts permit data exactly at the cap and at the five minute limit', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote)
      .mockResolvedValueOnce(quoteFor())
      .mockResolvedValueOnce(quoteFor(11155111, { permitData: permitFor({ amount: CAP.toString(), expiration: 300 }) }))
    expect((await executeSwap(deps, REQ)).swapTx).toBe(HASH)
  })

  it('returns sign_failed and never sends when signing throws', async () => {
    const permitData = permitFor()
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        signTransaction: vi.fn(async () => RAW),
        sendRawTransaction: vi.fn(async () => HASH),
        signTypedData: vi.fn(async () => Promise.reject(new Error('user rejected'))),
      },
    })
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor()).mockResolvedValueOnce(quoteFor(11155111, { permitData }))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('returns sign_failed with no spend and no send when signing the transaction throws', async () => {
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        signTransaction: vi.fn(async () => Promise.reject(new Error('no gas estimate'))),
        sendRawTransaction: vi.fn(async () => HASH),
        signTypedData: vi.fn(),
      },
    })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.addDailySpend).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('reports the hash as unknown and keeps the spend when the send times out', async () => {
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        signTransaction: vi.fn(async () => RAW),
        sendRawTransaction: vi.fn(async () => Promise.reject(new Error('socket timeout'))),
        signTypedData: vi.fn(),
      },
    })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: HASH, error: 'swap_outcome_unknown', vetoed: false })
    expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
    expect(deps.waitForReceipt).not.toHaveBeenCalled()
  })

  it('returns broadcast_rejected with no hash when the node rejects the funds', async () => {
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        signTransaction: vi.fn(async () => RAW),
        sendRawTransaction: vi.fn(async () => Promise.reject(new InsufficientFundsError())),
        signTypedData: vi.fn(),
      },
    })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'broadcast_rejected', vetoed: false })
    expect(deps.waitForReceipt).not.toHaveBeenCalled()
    expect(deps.recordGas).not.toHaveBeenCalled()
  })

  it('reports the hash as unknown on nonce too low, since our own retried send may have landed', async () => {
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        signTransaction: vi.fn(async () => RAW),
        sendRawTransaction: vi.fn(async () => Promise.reject(new NonceTooLowError())),
        signTypedData: vi.fn(),
      },
    })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: HASH, error: 'swap_outcome_unknown', vetoed: false })
    expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
    expect(deps.waitForReceipt).not.toHaveBeenCalled()
  })

  it('logs the send failure without the RPC URL or the request body', async () => {
    const deps = makeDeps({
      wallet: {
        address: WALLET,
        signTransaction: vi.fn(async () => RAW),
        sendRawTransaction: vi.fn(async () =>
          Promise.reject(new HttpRequestError({ url: 'https://rpc.example/v2/SECRETKEY', body: { params: ['0xSIGNED'] } })),
        ),
        signTypedData: vi.fn(),
      },
    })
    await executeSwap(deps, REQ)
    const logged = JSON.stringify(vi.mocked(deps.log.error).mock.calls)
    expect(logged).toContain('HTTP request failed')
    expect(logged).not.toContain('SECRETKEY')
    expect(logged).not.toContain('0xSIGNED')
  })

  it('returns sign_failed and sends nothing when the guard check throws', async () => {
    const deps = makeDeps({ enforce: vi.fn(async () => Promise.reject(new Error('db down'))) })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('returns quote_failed and sends nothing when the spot probe fails', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('UPSTREAM', 'HTTP 503'))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.uniswap.quote).toHaveBeenCalledTimes(1)
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    expect(deps.addDailySpend).not.toHaveBeenCalled()
  })

  it('still returns the swap result when the gas ledger write fails', async () => {
    const log = silent()
    const deps = makeDeps({ recordGas: vi.fn(async () => Promise.reject(new Error('hcs down'))), log })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: HASH, error: null, vetoed: false })
    expect(log.error).toHaveBeenCalledWith('ledger write failed', expect.objectContaining({ label: 'gas' }))
  })
})

// A fake JSON-RPC node for the viem wallet: every call the wallet makes, with canned answers.
function fakeRpc(over: Record<string, (params: unknown[]) => unknown> = {}) {
  const calls: string[] = []
  const block = {
    number: '0x1',
    hash: HASH,
    parentHash: HASH,
    timestamp: '0x1',
    gasLimit: '0x1c9c380',
    gasUsed: '0x0',
    baseFeePerGas: '0x1',
    miner: WALLET,
    difficulty: '0x0',
    totalDifficulty: '0x0',
    extraData: '0x',
    nonce: '0x0000000000000000',
    logsBloom: '0x' + '00'.repeat(256),
    mixHash: HASH,
    receiptsRoot: HASH,
    sha3Uncles: HASH,
    stateRoot: HASH,
    transactionsRoot: HASH,
    transactions: [],
    uncles: [],
    size: '0x0',
  }
  const receipt = {
    transactionHash: HASH,
    blockHash: HASH,
    blockNumber: '0x1',
    transactionIndex: '0x0',
    from: WALLET,
    to: OTHER,
    contractAddress: null,
    cumulativeGasUsed: '0x1',
    effectiveGasPrice: '0x2',
    gasUsed: '0x186a0',
    logs: [],
    logsBloom: '0x' + '00'.repeat(256),
    status: '0x1',
    type: '0x2',
  }
  const handlers: Record<string, (params: unknown[]) => unknown> = {
    eth_chainId: () => '0xaa36a7',
    eth_getTransactionCount: () => '0x0',
    eth_estimateGas: () => '0x5208',
    eth_gasPrice: () => '0x1',
    eth_maxPriorityFeePerGas: () => '0x1',
    eth_getBlockByNumber: () => block,
    eth_sendRawTransaction: () => HASH,
    eth_getTransactionReceipt: () => receipt,
    ...over,
  }
  const transport = custom({
    request: async ({ method, params }: { method: string; params?: unknown }) => {
      calls.push(method)
      const handler = handlers[method]
      if (!handler) throw new Error(`unmocked ${method}`)
      return handler((params ?? []) as unknown[])
    },
  })
  return { calls, transport }
}

describe('executeSwap UP (USDC to WETH)', () => {
  const UP = { ...REQ, dir: 'UP' as const }
  const UP_APPROVAL = (data: Hex, to: Address = USDC) => ({ to, data, value: '0' })
  const upSwap = (price = 5000n, over: Partial<SwapDeps> = {}) => {
    const deps = makeDeps(over)
    vi.mocked(deps.uniswap.quote).mockImplementation(poolUp(price))
    return deps
  }
  // The probe answers first; the second quote is the swap quote, carrying the permit under test.
  const finalWith = (permitData: unknown, price = 5000n) => async (req: { amountIn: string; slippageTolerance?: number }) => ({
    ...(await poolUp(price)(req)),
    raw: { quote: { quoteId: 'q-1', slippage: req.slippageTolerance }, permitData },
  })
  const permitUp = (details: Record<string, unknown> = {}, spender: Address = ROUTER) =>
    permitFor({ token: USDC, amount: '5000000', ...details }, spender)

  it('quotes USDC in and WETH out, with the USDC input at the plan size', async () => {
    const deps = upSwap()
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: HASH, error: null, vetoed: false })
    expect(deps.uniswap.quote).toHaveBeenNthCalledWith(1, expect.objectContaining({ direction: 'UP', amountIn: '1000000' }), { priority: 'score' })
    expect(deps.uniswap.quote).toHaveBeenNthCalledWith(2, expect.objectContaining({ direction: 'UP', amountIn: '5000000' }), { priority: 'score' })
    expect(deps.uniswap.quote).toHaveBeenCalledTimes(2)
  })

  it('sends DOWN quotes with the WETH input', async () => {
    const deps = makeDeps()
    await executeSwap(deps, REQ)
    expect(deps.uniswap.quote).toHaveBeenCalledWith(expect.objectContaining({ direction: 'DOWN' }), { priority: 'score' })
  })

  it('passes at the exact upper and lower edges of the reference band', async () => {
    expect((await executeSwap(upSwap(5000n, { referencePrice: () => '5025' }), UP)).swapTx).toBe(HASH)
    expect((await executeSwap(upSwap(5000n, { referencePrice: () => '4975' }), UP)).swapTx).toBe(HASH)
  })

  it.each([
    ['one unit above the upper edge', '5025.000000000001', 'price_below_reference'],
    ['one unit below the lower edge', '4974.999999999999', 'price_above_reference'],
  ])('vetoes a pool %s before any approval', async (_name, ref, reason) => {
    const deps = upSwap(5000n, { referencePrice: () => ref })
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.uniswap.checkApproval).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it.each([
    ['1% dearer than the reference, so less WETH out', 5050n, 'price_above_reference'],
    ['1% cheaper than the reference, so more WETH out', 4950n, 'price_below_reference'],
    ['30x dearer, like a thin Sepolia pool', 150_000n, 'price_above_reference'],
  ])('vetoes a probe on a pool %s before any approval or send', async (_name, price, reason) => {
    const deps = upSwap(price)
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
    expect(deps.uniswap.checkApproval).not.toHaveBeenCalled()
    expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    expect(deps.addDailySpend).not.toHaveBeenCalled()
  })

  it('vetoes a manipulated pool at 10 USDC per WETH before any approval or signing', async () => {
    const deps = upSwap(10n)
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: 'price_below_reference', vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason: 'price_below_reference', sizeUsd: SIZE, roundId: ROUND })
    expect(deps.uniswap.checkApproval).not.toHaveBeenCalled()
    expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    expect(deps.addDailySpend).not.toHaveBeenCalled()
  })

  it.each([
    ['1% dearer than the reference', 5050n, 'price_above_reference'],
    ['1% cheaper than the reference', 4950n, 'price_below_reference'],
  ])('vetoes a swap quote %s with no send, after the probe passed', async (_name, price, reason) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockImplementationOnce(poolUp(5000n)).mockImplementation(poolUp(price))
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
    expect(deps.addDailySpend).not.toHaveBeenCalled()
  })

  it.each([
    ['missing', null],
    ['zero', '0'],
    ['malformed', 'n/a'],
  ])('vetoes with no_reference_price when the reference is %s, before any quote', async (_name, price) => {
    const deps = makeDeps({ referencePrice: () => price })
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: 'no_reference_price', vetoed: true })
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('returns quote_failed and sends nothing when the spot probe fails', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('UPSTREAM', 'HTTP 503'))
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('returns no_route without a send when the USDC to WETH quote has no route', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockRejectedValueOnce(new UniswapError('NO_ROUTE', 'HTTP 404'))
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: 'no_route', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('approves exactly the USDC plan to Permit2 and never broadcasts a maxUint256 approval', async () => {
    const deps = upSwap()
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: UP_APPROVAL(approveData(PERMIT2, maxUint256)) })
    expect(await executeSwap(deps, UP)).toMatchObject({ swapTx: HASH, vetoed: false })
    expect(deps.uniswap.checkApproval).toHaveBeenCalledWith(expect.objectContaining({ token: USDC, amount: '5000000' }))
    const [approve] = vi.mocked(deps.wallet.signTransaction).mock.calls[0]!
    expect(approve).toEqual({ to: USDC, data: approveData(PERMIT2, 5_000_000n), value: 0n })
    expect(approve.data.slice(0, 10)).toBe('0x095ea7b3')
    expect(approve.data).not.toContain(maxUint256.toString(16))
    expect(deps.wallet.signTransaction).toHaveBeenCalledTimes(2)
  })

  it.each([
    ['WETH', UP_APPROVAL(approveData(PERMIT2, maxUint256), WETH), 'approval_token_mismatch'],
    ['an unknown spender', UP_APPROVAL(approveData(OTHER, maxUint256)), 'approval_spender_mismatch'],
    ['the router as spender', UP_APPROVAL(approveData(ROUTER, maxUint256)), 'approval_spender_mismatch'],
  ])('vetoes an API approval naming %s with no send', async (_name, tx, reason) => {
    const deps = upSwap()
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: tx })
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.signTransaction).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('sends nothing when the final quote input is not the USDC plan', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote)
      .mockImplementationOnce(poolUp(5000n))
      .mockImplementationOnce(async (req) => ({ ...(await poolUp(5000n)(req)), amountIn: '4000000' }))
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: 'quote_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('re-quotes with a tighter on-chain tolerance when the WETH floor sits below the plan floor', async () => {
    const deps = upSwap(5015n)
    expect(await executeSwap(deps, UP)).toMatchObject({ swapTx: HASH, vetoed: false })
    expect(deps.uniswap.quote).toHaveBeenCalledTimes(3)
    const tol = vi.mocked(deps.uniswap.quote).mock.calls[2]![0].slippageTolerance!
    expect(tol).toBeLessThan(0.5)
    expect(vi.mocked(deps.uniswap.quote).mock.calls[2]![0]).toMatchObject({ direction: 'UP', amountIn: '5000000' })
  })

  it('signs the canonical Permit2 PermitSingle for the USDC permit', async () => {
    const deps = upSwap()
    const permitData = permitUp()
    vi.mocked(deps.uniswap.quote).mockImplementationOnce(poolUp(5000n)).mockImplementationOnce(finalWith(permitData))
    expect(await executeSwap(deps, UP)).toMatchObject({ swapTx: HASH, vetoed: false })
    expect(deps.wallet.signTypedData).toHaveBeenCalledWith({
      domain: { name: 'Permit2', chainId: 11155111, verifyingContract: PERMIT2 },
      types: {
        PermitDetails: expect.arrayContaining([{ name: 'nonce', type: 'uint48' }]),
        PermitSingle: expect.arrayContaining([{ name: 'sigDeadline', type: 'uint256' }]),
      },
      primaryType: 'PermitSingle',
      message: {
        details: { token: USDC, amount: 5_000_000n, expiration: 120n, nonce: 0n },
        spender: ROUTER,
        sigDeadline: 120n,
      },
    })
    expect(deps.uniswap.swap).toHaveBeenCalledWith(expect.objectContaining({ signature: '0x' + '11'.repeat(65), permitData }))
  })

  it.each([
    ['WETH as the permit token', permitUp({ token: WETH }), 'permit_token_mismatch'],
    ['an amount above the USDC plan', permitUp({ amount: '5000001' }), 'permit_over_cap'],
    ['another spender than the router', permitUp({}, OTHER), 'permit_spender_mismatch'],
    ['an expiry more than five minutes away', permitUp({ expiration: 301 }), 'permit_expiry_too_far'],
  ])('vetoes permit data with %s before signing or sending', async (_name, permitData, reason) => {
    const deps = upSwap()
    vi.mocked(deps.uniswap.quote).mockImplementationOnce(poolUp(5000n)).mockImplementationOnce(finalWith(permitData))
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: reason, vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason, sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.signTypedData).not.toHaveBeenCalled()
    expect(deps.uniswap.swap).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('counts the spend as the USDC plan size that left the wallet', async () => {
    const deps = upSwap()
    await executeSwap(deps, UP)
    expect(deps.addDailySpend).toHaveBeenCalledTimes(1)
    expect(deps.addDailySpend).toHaveBeenCalledWith(SIZE)
  })

  it('returns the guard veto before any quote on UP', async () => {
    const deps = upSwap(5000n, { enforce: vi.fn(async () => ({ allow: false as const, reason: 'over_daily_cap' as const })) })
    expect(await executeSwap(deps, UP)).toEqual({ swapTx: null, error: 'over_daily_cap', vetoed: true })
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
  })
})

describe('executorClient', () => {
  it('quotes and builds the swap for the ghost wallet, which is the /swap from', async () => {
    const bodies: Array<{ path: string; body: Record<string, unknown> }> = []
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      const path = new URL(url).pathname
      const body = JSON.parse(String(init.body)) as Record<string, unknown>
      bodies.push({ path, body })
      const json = path.endsWith('/quote')
        ? { quote: { quoteId: 'q-1', chainId: 11155111, input: { amount: body.amount }, output: { amount: '5000000' }, slippage: 0.5 } }
        : path.endsWith('/check_approval')
          ? { approval: null }
          : { swap: { to: ROUTER, data: '0xdead', value: '0', from: WALLET, chainId: 11155111 } }
      return new Response(JSON.stringify(json), { status: 200, headers: { 'content-type': 'application/json' } })
    })
    const ctx = { config: { UNISWAP_API_KEY: 'key' }, fetch, clock: () => new Date(0), log: silent() } as unknown as Context
    const deps = makeDeps({ uniswap: executorClient(ctx, WALLET) })
    expect((await executeSwap(deps, REQ)).swapTx).toBe(HASH)
    const quote = bodies.find((b) => b.path.endsWith('/quote'))
    expect(quote?.body.swapper).toBe(WALLET)
    expect(bodies.find((b) => b.path.endsWith('/swap'))).toBeDefined()
  })
})

describe('vetoRecorder', () => {
  it('writes a guardrail veto to the ledger topic with the round as ref and amount 0', async () => {
    const hcs = createFakeHcs()
    await vetoRecorder(hcs)({ reason: 'paused', sizeUsd: SIZE, roundId: ROUND })
    expect(hcs.messages('ledger')).toEqual([
      expect.objectContaining({ type: 'ledger', kind: 'veto', source: 'guardrail', amount: '0', unit: 'tinybar', ref: ROUND }),
    ])
  })
})

describe('referencePrice', () => {
  const at = (iso: string) => Date.parse(iso)
  const source = () => {
    const ring = createRing(10)
    ring.push({ ts: '2026-12-05T10:00:00Z', price: '3000.5', quoteId: 'q-1' })
    return ring
  }

  it('returns the latest sample within the last 60 s', () => {
    expect(referencePrice(at('2026-12-05T10:00:59Z'), source())).toBe('3000.5')
  })

  it('returns null once the newest sample is older than 60 s, so the swap vetoes', () => {
    expect(referencePrice(at('2026-12-05T10:01:01Z'), source())).toBeNull()
  })

  it('returns null when the ring holds no sample', () => {
    expect(referencePrice(at('2026-12-05T10:00:01Z'), createRing(10))).toBeNull()
  })
})

describe('buildWallet', () => {
  it('refuses a chain without a config', () => {
    expect(() => buildWallet(KEY, 1, fakeRpc().transport)).toThrow('SWAP_CHAIN_ID 1 has no chain config')
  })

  it('signs locally and only sends the raw transaction when asked', async () => {
    const rpc = fakeRpc()
    const { wallet } = buildWallet(KEY, 11155111, rpc.transport)
    expect(wallet.address).toBe(privateKeyToAccount(KEY).address)
    const raw = await wallet.signTransaction({ to: ROUTER, data: '0xdead', value: 0n })
    expect(raw).toMatch(/^0x02/)
    expect(rpc.calls).not.toContain('eth_sendRawTransaction')
    await wallet.sendRawTransaction(raw)
    expect(rpc.calls).toContain('eth_sendRawTransaction')
  })

  it('maps the receipt and passes the timeout to the wait', async () => {
    const rpc = fakeRpc()
    const { waitForReceipt } = buildWallet(KEY, 11155111, rpc.transport)
    expect(await waitForReceipt(HASH, 30_000)).toEqual({
      status: 'success',
      gasUsed: 100_000n,
      effectiveGasPrice: 2n,
    })
  })

  it('rejects a receipt that never arrives once the timeout passes', async () => {
    const rpc = fakeRpc({ eth_getTransactionReceipt: () => null })
    const { waitForReceipt } = buildWallet(KEY, 11155111, rpc.transport)
    await expect(waitForReceipt(HASH, 20)).rejects.toThrow()
  })

  it('signs typed data locally without touching the node', async () => {
    const rpc = fakeRpc()
    const { wallet } = buildWallet(KEY, 11155111, rpc.transport)
    const sig = await wallet.signTypedData({
      domain: { name: 'Permit2', chainId: 11155111 },
      types: { Permit: [{ name: 'amount', type: 'uint256' }] },
      primaryType: 'Permit',
      message: { amount: '1' },
    })
    expect(sig).toMatch(/^0x[0-9a-f]{130}$/)
    expect(rpc.calls).toEqual([])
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

  it('answers 200 vetoed with no send when a guardrail breaches, even if the veto ledger write fails', async () => {
    const deps = makeDeps({
      enforce: vi.fn(async () => ({ allow: false as const, reason: 'paused' as const })),
      recordVeto: vi.fn(async () => Promise.reject(new Error('veto ledger payload not wired (#25)'))),
    })
    const res = await send(deps, REQ)
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ swapTx: null, error: 'paused', vetoed: true })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('answers 200 with the UP swap hash when the pool is in band of the reference', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.quote).mockImplementation(poolUp(5000n))
    const res = await send(deps, { ...REQ, dir: 'UP' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ swapTx: HASH, error: null, vetoed: false })
  })

  it('runs two swaps one after the other, so the second sees the first spend against the cap', async () => {
    let spent = 0
    const cap = SIZE
    const deps = makeDeps({
      enforce: vi.fn(async () => {
        const seen = spent
        await new Promise((done) => setTimeout(done, 5))
        return seen + SIZE > cap ? { allow: false as const, reason: 'over_daily_cap' as const } : { allow: true as const }
      }),
      addDailySpend: vi.fn(async (sizeUsd: number) => {
        spent += sizeUsd
      }),
    })
    const server = app(deps)
    const [a, b] = await Promise.all([
      request(server).post('/internal/swap').set('x-internal-token', 'secret').send(REQ),
      request(server).post('/internal/swap').set('x-internal-token', 'secret').send(REQ),
    ])
    const outcomes = [a.body, b.body].sort((x, y) => Number(x.vetoed) - Number(y.vetoed))
    expect(outcomes).toEqual([
      { swapTx: HASH, error: null, vetoed: false },
      { swapTx: null, error: 'over_daily_cap', vetoed: true },
    ])
    expect(spent).toBe(SIZE)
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
