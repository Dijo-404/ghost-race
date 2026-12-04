import { InsufficientFundsError, NonceTooLowError, custom, keccak256, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it, vi } from 'vitest'
import request from 'supertest'
import type { Context } from './ctx.js'
import { buildWallet, createSwapRouter } from './internal/swap.js'
import { createServer } from './server.js'
import { ROUTERS, executeSwap, type Receipt, type SwapDeps } from './swap.js'
import { UniswapError } from './uniswap.js'

const WALLET = '0x1111111111111111111111111111111111111111' as Address
const WETH = '0x2222222222222222222222222222222222222222' as Address
const ROUTER = ROUTERS[11155111]!
const OTHER = '0x3333333333333333333333333333333333333333' as Address
const RAW = ('0x02' + 'ee'.repeat(40)) as Hex
const HASH = keccak256(RAW)
const KEY = ('0x' + '42'.repeat(32)) as Hex
const ROUND = 'r-2026-12-05T10:05Z'
const SIZE = 5
const BUDGET = 40_000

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
    raw: { quote: { quoteId: 'q-1', slippage: 0.5 }, ...raw },
  }
}

const approvalTx = { to: WETH, data: '0x095ea7b3', value: '0' }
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
    now: () => 0,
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

  it('returns direction_unsupported for UP without any approval, quote or send', async () => {
    const deps = makeDeps()
    const out = await executeSwap(deps, { ...REQ, dir: 'UP' })
    expect(out).toEqual({ swapTx: null, error: 'direction_unsupported', vetoed: false })
    expect(deps.enforce).toHaveBeenCalledTimes(1)
    expect(deps.uniswap.checkApproval).not.toHaveBeenCalled()
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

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
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
  })

  it('never reports the approval hash when the approval receipt throws', async () => {
    const deps = makeDeps({
      waitForReceipt: vi.fn(async () => Promise.reject(new Error('rpc timeout'))),
    })
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: approvalTx })
    const out = await executeSwap(deps, REQ)
    expect(out).toEqual({ swapTx: null, error: 'swap_outcome_unknown', vetoed: false })
    expect(deps.uniswap.quote).not.toHaveBeenCalled()
    expect(deps.wallet.sendRawTransaction).toHaveBeenCalledTimes(1)
  })

  it('returns approval_failed without a send when checkApproval throws', async () => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockRejectedValueOnce(new Error('boom'))
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it.each([
    ['another contract', { ...approvalTx, to: OTHER }],
    ['ETH value', { ...approvalTx, value: '100' }],
    ['empty calldata', { ...approvalTx, data: '0x' }],
    ['another chain', { ...approvalTx, chainId: 1 }],
  ])('refuses an approval to %s with no send', async (_name, tx) => {
    const deps = makeDeps()
    vi.mocked(deps.uniswap.checkApproval).mockResolvedValueOnce({ approval: tx })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'approval_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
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
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce({ ...quote, raw: { ...quote.raw, ...raw } })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'slippage_too_high', vetoed: true })
    expect(deps.recordVeto).toHaveBeenCalledWith({ reason: 'slippage_too_high', sizeUsd: SIZE, roundId: ROUND })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
  })

  it('accepts slippage equal to maxSlipBps / 100', async () => {
    const deps = makeDeps()
    expect((await executeSwap(deps, { ...REQ, maxSlipBps: 50 })).swapTx).toBe(HASH)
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
        signTransaction: vi.fn(async () => RAW),
        sendRawTransaction: vi.fn(async () => HASH),
        signTypedData: vi.fn(async () => Promise.reject(new Error('user rejected'))),
      },
    })
    vi.mocked(deps.uniswap.quote).mockResolvedValueOnce(quoteFor(11155111, { permitData }))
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

  it.each([new NonceTooLowError(), new InsufficientFundsError()])(
    'returns broadcast_rejected with no hash when the node rejects the raw tx (%s)',
    async (rejection) => {
      const deps = makeDeps({
        wallet: {
          address: WALLET,
          signTransaction: vi.fn(async () => RAW),
          sendRawTransaction: vi.fn(async () => Promise.reject(rejection)),
          signTypedData: vi.fn(),
        },
      })
      expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'broadcast_rejected', vetoed: false })
      expect(deps.waitForReceipt).not.toHaveBeenCalled()
      expect(deps.recordGas).not.toHaveBeenCalled()
    },
  )

  it('returns sign_failed and sends nothing when the guard check throws', async () => {
    const deps = makeDeps({ enforce: vi.fn(async () => Promise.reject(new Error('db down'))) })
    expect(await executeSwap(deps, REQ)).toEqual({ swapTx: null, error: 'sign_failed', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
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

  it('answers 200 direction_unsupported for UP', async () => {
    const deps = makeDeps()
    const res = await send(deps, { ...REQ, dir: 'UP' })
    expect(res.status).toBe(200)
    expect(res.body).toEqual({ swapTx: null, error: 'direction_unsupported', vetoed: false })
    expect(deps.wallet.sendRawTransaction).not.toHaveBeenCalled()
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
