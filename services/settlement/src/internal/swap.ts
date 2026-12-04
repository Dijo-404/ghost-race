import { Router } from 'express'
import { createPublicClient, createWalletClient, http, type Address, type Hex, type Transport, type TransactionSerializable } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { sepolia } from 'viem/chains'
import { z } from 'zod'
import { createBucket, wait } from '../bucket.js'
import { loadConfig } from '../config.js'
import { createContext, type Context } from '../ctx.js'
import { addDailySpend, checkSwap, readDailySpend } from '../guardrails.js'
import { createHcsPublisher, type HcsPublisher } from '../hcs.js'
import { recordGas, recordVeto } from '../ledger.js'
import { createLogger } from '../log.js'
import { ring, type Ring } from '../prices.js'
import { errorSummary, executeSwap, type Receipt, type SwapDeps, type TxRequest, type TypedPermit } from '../swap.js'
import { createUniswapClient, type UniswapClient } from '../uniswap.js'

// Sepolia WETH and USDC, as in uniswap.ts TOKENS[11155111].
const SEPOLIA_WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14' as Address
const SEPOLIA_USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' as Address
const PRICE_FRESH_MS = 60_000

// Latest mainnet sample from the last 60 s, or null: a stale price vetoes the swap rather than being guessed.
export function referencePrice(now: number, source: Ring = ring): string | null {
  return source.since(now - PRICE_FRESH_MS).at(-1)?.price ?? null
}

const body = z.object({
  roundId: z.string().regex(/^r-/),
  dir: z.enum(['UP', 'DOWN', 'FLAT']),
  sizeUsd: z.number().nonnegative(),
  maxSlipBps: z.number().int().min(0).max(100),
})

const log = createLogger()

export function vetoRecorder(hcs: HcsPublisher): SwapDeps['recordVeto'] {
  // shortcut: veto amount is 0, the ledger has no USD-to-tinybar rule; upgrade when protocol.md sets one.
  return ({ roundId }) => recordVeto(hcs, { amountTinybar: '0', ref: roundId })
}

// The swapper is the ghost wallet: Uniswap builds quote and calldata for it, and /swap must echo it as `from`.
export function executorClient(ctx: Context, swapper: Address): UniswapClient {
  // shortcut: a second rate bucket, so the executor and sharedClient each get 6/s; share one bucket once #18 exports it.
  return createUniswapClient({
    apiKey: ctx.config.UNISWAP_API_KEY,
    swapper,
    fetch: ctx.fetch,
    clock: ctx.clock,
    sleep: wait,
    bucket: createBucket({ ratePerSec: 6, clock: ctx.clock, sleep: wait }),
    log: ctx.log,
  })
}

export function createSwapRouter(getDeps: () => SwapDeps): Router {
  const router = Router()
  // One swap at a time: the daily cap check and its spend add must not interleave with another swap.
  let queue: Promise<unknown> = Promise.resolve()
  const serial = <T>(run: () => Promise<T>): Promise<T> => {
    const next = queue.then(run)
    queue = next.catch(() => undefined)
    return next
  }
  router.post('/swap', async (req, res) => {
    const parsed = body.safeParse(req.body)
    if (!parsed.success) {
      res.status(400).json({ error: { code: 'BAD_REQUEST', message: 'Body must be roundId, dir, sizeUsd, maxSlipBps.' } })
      return
    }
    try {
      res.json(await serial(() => executeSwap(getDeps(), parsed.data)))
    } catch (err) {
      log.error('swap setup failed', { error: errorSummary(err) })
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
    uniswap: executorClient(ctx, wallet.address),
    wallet,
    waitForReceipt,
    chainId: config.SWAP_CHAIN_ID,
    weth: SEPOLIA_WETH,
    usdc: SEPOLIA_USDC,
    now: () => clock().getTime(),
    referencePrice: () => referencePrice(clock().getTime()),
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
    recordVeto: vetoRecorder(hcs),
    recordGas: ({ roundId, amountWei, tx }) => recordGas(hcs, { amountWei, tx, ref: roundId }),
    log,
  }
  return live
}

export default createSwapRouter(liveDeps)
