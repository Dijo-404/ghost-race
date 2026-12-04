import { Router } from 'express'
import { createPublicClient, createWalletClient, http, type Address, type Hex, type Transport, type TransactionSerializable } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { z } from 'zod'
import { loadConfig } from '../config.js'
import { createContext } from '../ctx.js'
import { addDailySpend, checkSwap, readDailySpend } from '../guardrails.js'
import { createHcsPublisher } from '../hcs.js'
import { recordGas } from '../ledger.js'
import { createLogger } from '../log.js'
import { ring } from '../prices.js'
import { executeSwap, type Receipt, type SwapDeps, type TxRequest, type TypedPermit } from '../swap.js'
import { sharedClient } from '../uniswap.js'

// Sepolia WETH, as in uniswap.ts TOKENS[11155111].
const SEPOLIA_WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14' as Address
const PRICE_FRESH_MS = 60_000

const body = z.object({
  roundId: z.string().regex(/^r-/),
  dir: z.enum(['UP', 'DOWN', 'FLAT']),
  sizeUsd: z.number().nonnegative(),
  maxSlipBps: z.number().int().min(0).max(100),
})

const log = createLogger()

export function createSwapRouter(getDeps: () => SwapDeps): Router {
  const router = Router()
  router.post('/swap', async (req, res) => {
    const parsed = body.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Body must be roundId, dir, sizeUsd, maxSlipBps.' } })
      return
    }
    try {
      res.json(await executeSwap(getDeps(), parsed.data))
    } catch (err) {
      log.error('swap setup failed', { error: String(err) })
      res.json({ swapTx: null, error: 'sign_failed', vetoed: false })
    }
  })
  return router
}

let live: SwapDeps | undefined

export function buildWallet(key: Hex, chainId: number, transport: Transport) {
  if (chainId !== sepolia.id) throw new Error(`SWAP_CHAIN_ID ${chainId} has no chain config`)
  const account = privateKeyToAccount(key)
  const wallet = createWalletClient({ account, chain: sepolia, transport })
  const publicClient = createPublicClient({ chain: sepolia, transport })
  return {
    wallet: {
      address: account.address,
      signTransaction: async (tx: TxRequest): Promise<Hex> => {
        const request = await wallet.prepareTransactionRequest({ account, to: tx.to, data: tx.data, value: tx.value })
        return account.signTransaction(request as TransactionSerializable)
      },
      sendRawTransaction: (raw: Hex) => publicClient.sendRawTransaction({ serializedTransaction: raw }),
      signTypedData: (permit: TypedPermit) => wallet.signTypedData({ account, ...permit }),
    },
    waitForReceipt: async (hash: Hex, timeoutMs: number): Promise<Receipt> => {
      const receipt = await publicClient.waitForTransactionReceipt({ hash, timeout: timeoutMs })
      return { status: receipt.status, gasUsed: receipt.gasUsed, effectiveGasPrice: receipt.effectiveGasPrice }
    },
  }
}

// Built on the first request, not at import: the loader imports this module before config is needed.
function liveDeps(): SwapDeps {
  if (live) return live
  const ctx = createContext(loadConfig())
  const { config, clock } = ctx
  const { wallet, waitForReceipt } = buildWallet(config.GHOST_EVM_KEY as Hex, config.SWAP_CHAIN_ID, http(config.SEPOLIA_RPC_URL))
  const hcs = createHcsPublisher(config)
  live = {
    uniswap: sharedClient(ctx),
    wallet,
    waitForReceipt,
    chainId: config.SWAP_CHAIN_ID,
    weth: SEPOLIA_WETH,
    now: () => clock().getTime(),
    latestPriceUsd: () => {
      const last = ring.since(clock().getTime() - PRICE_FRESH_MS).at(-1)
      return last ? Number(last.price) : null
    },
    enforce: async ({ sizeUsd, maxSlipBps }) =>
      checkSwap({
        tokenIn: 'WETH',
        tokenOut: 'USDC',
        sizeUsd,
        maxSlipBps,
        dailySpentCents: await readDailySpend(ctx.pool(), clock()),
        paused: config.GHOST_PAUSED,
        maxSwapUsd: config.MAX_SWAP_USD,
        maxDailyUsd: config.MAX_DAILY_USD,
      }),
    addDailySpend: (sizeUsd) => addDailySpend(ctx.pool(), clock(), sizeUsd),
    // shortcut: veto ledger payload is #25's, which is not merged; the veto still returns vetoed: true and logs, upgrade when #25 lands.
    recordVeto: () => Promise.reject(new Error('veto ledger payload not wired (#25)')),
    recordGas: ({ roundId, amountWei, tx }) => recordGas(hcs, { amountWei, tx, ref: roundId }),
    log,
  }
  return live
}

export default createSwapRouter(liveDeps)
