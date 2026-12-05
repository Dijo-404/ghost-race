import { z } from 'zod'
import { createBucket, wait, type Bucket, type Priority, type Sleep } from './bucket.js'
import type { Context } from './ctx.js'
import type { Logger } from './log.js'

const BASE_URL = 'https://trade-api.gateway.uniswap.org/v1'
const RATE_PER_SEC = 6
const TIMEOUT_MS = 2000
const MAX_ATTEMPTS = 4
// Waits sum to 1.25 s, so 4 timeouts plus waits stay within the 10 s budget (9.25 s).
const BACKOFF_MS = [250, 1000, 0]
const AMOUNT = /^[1-9]\d*$/

// WETH and USDC per chain. Mainnet: WETH9 and Circle USDC. Sepolia: testnet WETH and Circle USDC.
// Source: Uniswap default token list, https://tokens.uniswap.org (chains 1 and 11155111).
const TOKENS: Record<number, { WETH: string; USDC: string }> = {
  1: {
    WETH: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2',
    USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48',
  },
  11155111: {
    WETH: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14',
    USDC: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238',
  },
}

export type UniswapCode = 'ACCESS_DENIED' | 'RATE_LIMITED' | 'NO_ROUTE' | 'UPSTREAM' | 'TIMEOUT' | 'BAD_RESPONSE'

export class UniswapError extends Error {
  readonly code: UniswapCode
  constructor(code: UniswapCode, message: string) {
    super(message)
    this.name = 'UniswapError'
    this.code = code
  }
}

export type Json = Record<string, unknown>

const QUOTE_SWAPPER = '0x000000000000000000000000000000000000dEaD'

// DOWN sells WETH for USDC; UP buys WETH with USDC. amountIn is in the input token's base units.
export type QuoteRequest = { chainId: number; direction?: 'UP' | 'DOWN'; amountIn: string; slippageTolerance?: number; permitAmount?: 'EXACT' }

export type Quote = {
  quoteId: string
  chainId: number
  amountIn: string
  amountOut: string
  requestedAt: string
  raw: Json
}

export type ApprovalRequest = { walletAddress: string; token: string; amount: string; chainId: number }

export type SwapRequest = { quote: Json; signature?: string; permitData?: Json }

export type UniswapClient = {
  quote: (req: QuoteRequest, opts: { priority: Priority }) => Promise<Quote>
  checkApproval: (req: ApprovalRequest) => Promise<Json>
  swap: (req: SwapRequest) => Promise<Json>
}

export type ClientOptions = {
  apiKey: string
  baseUrl?: string
  swapper?: string
  fetch: typeof fetch
  clock: () => Date
  sleep: Sleep
  bucket: Bucket
  log: Logger
}

const quoteBody = z.looseObject({
  quote: z.looseObject({
    quoteId: z.string(),
    chainId: z.number().optional(),
    input: z.looseObject({ amount: z.string() }).optional(),
    output: z.looseObject({ amount: z.string().regex(AMOUNT) }),
  }),
})

const RETRYABLE = new Set<UniswapCode>(['RATE_LIMITED', 'UPSTREAM', 'TIMEOUT'])

function tokensFor(chainId: number): { WETH: string; USDC: string } {
  const tokens = TOKENS[chainId]
  if (!tokens) throw new Error(`no token addresses for chain ${chainId}`)
  return tokens
}

function failure(status: number, json: unknown): UniswapError {
  const errorCode = (json as { errorCode?: unknown } | undefined)?.errorCode
  if (status === 401 || status === 403) return new UniswapError('ACCESS_DENIED', `HTTP ${status}`)
  if (status === 429) return new UniswapError('RATE_LIMITED', 'HTTP 429')
  if (status === 404 || errorCode === 'NO_ROUTE') return new UniswapError('NO_ROUTE', `HTTP ${status}`)
  if (status >= 500) return new UniswapError('UPSTREAM', `HTTP ${status}`)
  return new UniswapError('BAD_RESPONSE', `HTTP ${status}`)
}

export function createUniswapClient(opts: ClientOptions): UniswapClient {
  const { apiKey, fetch, clock, sleep, bucket, log } = opts
  const baseUrl = opts.baseUrl ?? BASE_URL
  const swapper = opts.swapper ?? QUOTE_SWAPPER
  if (!apiKey) throw new Error('UNISWAP_API_KEY is not set')

  // The per-attempt timeout uses the injected sleep so tests run on a fake clock.
  async function timed<T>(run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const cancel = new AbortController()
    const timeout = new Promise<never>((_, reject) => {
      sleep(TIMEOUT_MS, cancel.signal).then(() => {
        if (cancel.signal.aborted) return
        cancel.abort()
        reject(new UniswapError('TIMEOUT', `no response within ${TIMEOUT_MS} ms`))
      })
    })
    try {
      return await Promise.race([run(cancel.signal), timeout])
    } finally {
      cancel.abort()
    }
  }

  async function post(path: string, body: unknown, priority: Priority): Promise<Json> {
    await bucket.acquire(priority)
    return timed(async (signal) => {
      let res: Response
      try {
        res = await fetch(`${baseUrl}${path}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', 'x-api-key': apiKey },
          body: JSON.stringify(body),
          signal,
        })
      } catch (err) {
        throw new UniswapError('UPSTREAM', `network error: ${(err as Error).message}`)
      }
      const json: unknown = await res.json().catch(() => undefined)
      if (!res.ok) throw failure(res.status, json)
      if (typeof json !== 'object' || json === null || Array.isArray(json)) {
        throw new UniswapError('BAD_RESPONSE', `HTTP ${res.status} without a JSON object`)
      }
      return json as Json
    })
  }

  async function quote({ chainId, direction = 'DOWN', amountIn, slippageTolerance, permitAmount }: QuoteRequest, { priority }: { priority: Priority }): Promise<Quote> {
    const tokens = tokensFor(chainId)
    if (!AMOUNT.test(amountIn)) throw new Error('amountIn must be a positive integer string')
    const [tokenIn, tokenOut] = direction === 'UP' ? [tokens.USDC, tokens.WETH] : [tokens.WETH, tokens.USDC]
    const body = {
      tokenIn,
      tokenInChainId: chainId,
      tokenOut,
      tokenOutChainId: chainId,
      amount: amountIn,
      type: 'EXACT_INPUT',
      // live-checked 2026-12-04: /quote requires swapper; BEST_PRICE without protocols returns a UniswapX DUTCH_V2 order on mainnet
      swapper,
      protocols: ['V2', 'V3', 'V4'],
      routingPreference: 'BEST_PRICE',
      ...(slippageTolerance === undefined ? {} : { slippageTolerance }),
      ...(permitAmount === undefined ? {} : { permitAmount }),
    }
    const requestedAt = clock().toISOString()
    for (let attempt = 1; ; attempt++) {
      try {
        const raw = await post('/quote', body, priority)
        const parsed = quoteBody.safeParse(raw)
        if (!parsed.success) throw new UniswapError('BAD_RESPONSE', 'quote without quoteId or valid output amount')
        const q = parsed.data.quote
        if ((q.chainId !== undefined && q.chainId !== chainId) || (q.input && q.input.amount !== amountIn)) {
          throw new UniswapError('BAD_RESPONSE', 'quote does not match the request')
        }
        return {
          quoteId: q.quoteId,
          chainId,
          amountIn,
          amountOut: q.output.amount,
          requestedAt,
          raw,
        }
      } catch (err) {
        if (!(err instanceof UniswapError) || !RETRYABLE.has(err.code) || attempt === MAX_ATTEMPTS) throw err
        log.warn('uniswap quote retry', { attempt, code: err.code })
        await sleep(BACKOFF_MS[attempt - 1] ?? 0)
      }
    }
  }

  return {
    quote,
    checkApproval: (req) => post('/check_approval', req, 'sample'),
    swap: (req) => post('/swap', req, 'sample'),
  }
}

let shared: UniswapClient | undefined
let bucket: Bucket | undefined

// One 6/s bucket per process: the key limit covers scoring quotes and swap-executor calls together.
export function sharedBucket(ctx: Context): Bucket {
  bucket ??= createBucket({ ratePerSec: RATE_PER_SEC, clock: ctx.clock, sleep: wait })
  return bucket
}

export function sharedClient(ctx: Context): UniswapClient {
  shared ??= createUniswapClient({
    apiKey: ctx.config.UNISWAP_API_KEY,
    fetch: ctx.fetch,
    clock: ctx.clock,
    sleep: wait,
    bucket: sharedBucket(ctx),
    log: ctx.log,
  })
  return shared
}
