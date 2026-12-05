import { privateKeyToAccount } from 'viem/accounts'
import { opt } from './env.js'

const BASE = 'https://trade-api.gateway.uniswap.org/v1'
const AMOUNT_IN = '1000000000000000000'
const GAP_MS = 200
const TESTNETS = [11155111, 1301]
const BAND_USD = { min: 500, max: 20000 }

// Source: Uniswap token list for each chain (mainnet WETH9 and Circle USDC; Sepolia testnet WETH and
// Circle USDC; Unichain Sepolia OP-stack WETH predeploy and Circle USDC). The Trading API returned
// usable quotes for these addresses on all three chains on 2026-12-04.
const TOKENS: Record<number, { WETH: string; USDC: string }> = {
  1: { WETH: '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2', USDC: '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' },
  11155111: { WETH: '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14', USDC: '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238' },
  1301: { WETH: '0x4200000000000000000000000000000000000006', USDC: '0x31d0220469e10c4E71834a79b1f276d740d3768F' },
}

export type Deps = {
  apiKey: string
  evmKey: string
  fetch: typeof fetch
  now: () => number
  sleep: (ms: number) => Promise<unknown>
  out: (line: string) => void
  err: (line: string) => void
}

type Reply = { ok: boolean; http: string; text: string; error?: string }

type Row = {
  chainId: number
  status: 'usable' | 'error'
  http: string
  amountOut?: string
  quoteId?: string
  route?: string
  price?: number
  error?: string
}

type QuoteJson = { routing?: unknown; quote?: { quoteId?: unknown; output?: { amount?: unknown }; route?: unknown } }

// Sequential calls, one request per 200 ms: under the 6 requests per second key limit.
function makeClient(d: Deps): (path: string, body: unknown) => Promise<Reply> {
  let last: number | undefined
  return async (path, body) => {
    if (last !== undefined) {
      const wait = last + GAP_MS - d.now()
      if (wait > 0) await d.sleep(wait)
    }
    last = d.now()
    try {
      const res = await d.fetch(`${BASE}${path}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-api-key': d.apiKey },
        body: JSON.stringify(body),
      })
      return { ok: res.ok, http: String(res.status), text: await res.text() }
    } catch (err) {
      return { ok: false, http: '-', text: '', error: `network error: ${(err as Error).message}` }
    }
  }
}

function firstLine(text: string): string {
  return text.split('\n')[0] || '(empty body)'
}

function failed(chainId: number, http: string, error: string): Row {
  return { chainId, status: 'error', http, error }
}

async function probeChain(
  call: (path: string, body: unknown) => Promise<Reply>,
  swapper: string,
  chainId: number,
  approval: boolean,
): Promise<Row> {
  const tokens = TOKENS[chainId]
  if (!tokens) throw new Error(`no token addresses for chain ${chainId}`)
  if (approval) {
    const check = await call('/check_approval', { walletAddress: swapper, token: tokens.WETH, amount: AMOUNT_IN, chainId })
    if (!check.ok) return failed(chainId, check.http, check.error ?? firstLine(check.text))
  }
  const quote = await call('/quote', {
    tokenIn: tokens.WETH,
    tokenInChainId: chainId,
    tokenOut: tokens.USDC,
    tokenOutChainId: chainId,
    amount: AMOUNT_IN,
    type: 'EXACT_INPUT',
    swapper,
    protocols: ['V2', 'V3', 'V4'],
    routingPreference: 'BEST_PRICE',
  })
  if (!quote.ok) return failed(chainId, quote.http, quote.error ?? firstLine(quote.text))
  let parsed: QuoteJson | null
  try {
    parsed = JSON.parse(quote.text) as QuoteJson
  } catch {
    parsed = null
  }
  const q = parsed?.quote
  const amountOut = q?.output?.amount
  if (typeof q?.quoteId !== 'string' || typeof amountOut !== 'string' || !/^[1-9]\d*$/.test(amountOut)) {
    const shape = `routing=${String(parsed?.routing)} first line=${firstLine(quote.text)}`
    return failed(chainId, quote.http, `no usable amountOut in quote response: ${shape}`)
  }
  return {
    chainId,
    status: 'usable',
    http: quote.http,
    amountOut,
    quoteId: q.quoteId,
    route: JSON.stringify({ routing: parsed?.routing, route: q.route }),
  }
}

function line(r: Row): string {
  if (r.status === 'error') return `chain=${r.chainId} status=error http=${r.http} error=${r.error}`
  const price = r.price === undefined ? '' : ` priceUsd=${r.price}`
  return `chain=${r.chainId} status=usable http=${r.http} amountOut=${r.amountOut} quoteId=${r.quoteId} route=${r.route}${price}`
}

export async function probe(d: Deps): Promise<number> {
  if (!d.apiKey) {
    d.err('Missing UNISWAP_API_KEY. Set it in the repo-root .env (key from the Uniswap Developer Platform).')
    return 1
  }
  let swapper: string
  try {
    if (!d.evmKey) throw new Error('unset')
    swapper = privateKeyToAccount(d.evmKey as `0x${string}`).address
  } catch {
    d.err('GHOST_EVM_KEY is missing or not a valid private key. Set it in the repo-root .env.')
    return 1
  }

  const call = makeClient(d)
  const main = await probeChain(call, swapper, 1, false)
  if (main.status === 'usable' && main.amountOut !== undefined) {
    main.price = Number(main.amountOut) / 1e6
    if (main.price < BAND_USD.min || main.price > BAND_USD.max) {
      d.err(`WARN mainnet price ${main.price} USD per WETH is outside ${BAND_USD.min} to ${BAND_USD.max}`)
    }
  }
  d.out(line(main))

  let swapChain: number | undefined
  for (const chainId of TESTNETS) {
    const row = await probeChain(call, swapper, chainId, true)
    d.out(line(row))
    if (row.status === 'usable' && swapChain === undefined) swapChain = chainId
  }
  d.out(swapChain === undefined ? 'no usable testnet route' : `SWAP_CHAIN_ID=${swapChain}`)
  return main.status === 'usable' && swapChain !== undefined ? 0 : 2
}

export default async function route(): Promise<void> {
  const code = await probe({
    apiKey: opt('UNISWAP_API_KEY', ''),
    evmKey: opt('GHOST_EVM_KEY', ''),
    fetch: globalThis.fetch,
    now: Date.now,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    out: (text) => console.log(text),
    err: (text) => console.error(text),
  })
  // run.ts resets process.exitCode to 0 once a script returns, so exit here.
  if (code !== 0) process.exit(code)
}
