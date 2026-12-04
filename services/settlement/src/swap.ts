import { BaseError, InsufficientFundsError, decodeFunctionData, encodeFunctionData, erc20Abi, keccak256, type Address, type Hex } from 'viem'
import { z } from 'zod'
import type { Check } from './guardrails.js'
import type { Logger } from './log.js'
import { UniswapError, type Json, type Quote, type UniswapClient } from './uniswap.js'

export type SwapRequest = { roundId: string; dir: 'UP' | 'DOWN' | 'FLAT'; sizeUsd: number; maxSlipBps: number }
export type SwapResult = { swapTx: Hex | null; error: string | null; vetoed: boolean }

export type TxRequest = { to: Address; data: Hex; value: bigint }
export type Receipt = { status: 'success' | 'reverted'; gasUsed: bigint; effectiveGasPrice: bigint }
export type TypedPermit = {
  domain: Record<string, unknown>
  types: Record<string, Array<{ name: string; type: string }>>
  primaryType: string
  message: Record<string, unknown>
}

export type SwapDeps = {
  uniswap: UniswapClient
  wallet: {
    address: Address
    signTransaction: (tx: TxRequest) => Promise<Hex>
    sendRawTransaction: (raw: Hex) => Promise<unknown>
    signTypedData: (permit: TypedPermit) => Promise<Hex>
  }
  waitForReceipt: (hash: Hex, timeoutMs: number) => Promise<Receipt>
  chainId: number
  weth: Address
  usdc: Address
  now: () => number
  // Mainnet ring price, USDC per WETH as priceOf writes it; null when no fresh sample exists.
  referencePrice: () => string | null
  enforce: (req: { roundId: string; sizeUsd: number; maxSlipBps: number }) => Promise<Check>
  addDailySpend: (sizeUsd: number) => Promise<void>
  recordVeto: (event: { reason: string; sizeUsd: number; roundId: string }) => Promise<unknown>
  recordGas: (event: { roundId: string; amountWei: string; tx: Hex }) => Promise<unknown>
  log: Logger
}

// Uniswap Universal Router per chain. Settlement only sends to these addresses.
export const ROUTERS: Record<number, Address> = {
  11155111: '0x3A9D48AB9751398BbFa63ad67599Bb04e4BdF98b',
}

// Uniswap Permit2, the same address on every chain. Approvals may only name it or the router.
const PERMIT2: Address = '0x000000000022D473030F116dDEE9F6B43aC78BA3'

// The ghost gives up after 60 s; the executor returns before that, so the hash reaches the reveal.
const DEADLINE_MS = 40_000

// Failure before any broadcast; the code is the route error string.
class Stop extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const HEX = /^0x[0-9a-fA-F]*$/
const txJson = z.looseObject({
  from: z.string().regex(ADDRESS).optional(),
  to: z.string().regex(ADDRESS),
  data: z.string().regex(HEX),
  value: z
    .string()
    .regex(/^(0x[0-9a-fA-F]+|\d+)$/)
    .optional(),
  chainId: z.number().int().optional(),
})
const slippageJson = z.object({ quote: z.object({ slippage: z.number() }) })

// Only a plain call to `to`, with no ETH value and calldata, on the expected chain, signed by `from`.
function toTx(raw: unknown, to: Address, from: Address, stop: string, chainId: number): TxRequest {
  const parsed = txJson.safeParse(raw)
  if (!parsed.success) throw new Stop(stop)
  const tx = parsed.data
  const value = BigInt(tx.value ?? 0)
  const ok =
    tx.to.toLowerCase() === to.toLowerCase() &&
    (tx.from === undefined || tx.from.toLowerCase() === from.toLowerCase()) &&
    value === 0n &&
    tx.data.length > 2 &&
    (tx.chainId === undefined || tx.chainId === chainId)
  if (!ok) throw new Stop(stop)
  return { to, data: tx.data as Hex, value }
}

// The API approval is read only to name what it asks for; its calldata is never broadcast. Returns a veto reason when it names another token or spender.
function apiApprovalVeto(raw: unknown, token: Address, chainId: number): string | null {
  const parsed = txJson.safeParse(raw)
  if (!parsed.success || BigInt(parsed.data.value ?? 0) !== 0n || (parsed.data.chainId ?? chainId) !== chainId) throw new Stop('approval_failed')
  if (parsed.data.to.toLowerCase() !== token.toLowerCase()) return 'approval_token_mismatch'
  let call
  try {
    call = decodeFunctionData({ abi: erc20Abi, data: parsed.data.data as Hex })
  } catch {
    throw new Stop('approval_failed')
  }
  if (call.functionName !== 'approve') throw new Stop('approval_failed')
  const [spender] = call.args as readonly [Address, bigint]
  return spender.toLowerCase() === PERMIT2.toLowerCase() ? null : 'approval_spender_mismatch'
}

// The only approval the ghost sends: exactly amountIn to Permit2, never maxUint256.
function approveTx(token: Address, amountIn: bigint): TxRequest {
  return { to: token, data: encodeFunctionData({ abi: erc20Abi, functionName: 'approve', args: [PERMIT2, amountIn] }), value: 0n }
}

// Strict: an extra field in the API's values fails closed instead of being silently dropped.
const permitBody = z.looseObject({
  domain: z.looseObject({ name: z.string(), chainId: z.coerce.number(), verifyingContract: z.string().regex(ADDRESS).optional() }),
  types: z.record(z.string(), z.array(z.looseObject({ name: z.string(), type: z.string() }))),
  values: z.strictObject({
    details: z.strictObject({
      token: z.string().regex(ADDRESS),
      amount: z.coerce.string().regex(/^\d+$/),
      expiration: z.coerce.string().regex(/^\d+$/),
      nonce: z.coerce.string().regex(/^\d+$/),
    }),
    spender: z.string().regex(ADDRESS),
    sigDeadline: z.coerce.string().regex(/^\d+$/),
  }),
})
const PERMIT_TTL_S = 300
const PERMIT_TYPES: TypedPermit['types'] = {
  PermitDetails: [
    { name: 'token', type: 'address' },
    { name: 'amount', type: 'uint160' },
    { name: 'expiration', type: 'uint48' },
    { name: 'nonce', type: 'uint48' },
  ],
  PermitSingle: [
    { name: 'details', type: 'PermitDetails' },
    { name: 'spender', type: 'address' },
    { name: 'sigDeadline', type: 'uint256' },
  ],
}

// Checks the API's permit, then builds the typed data locally: the API's types and domain are never signed. Returns a veto reason or the permit to sign.
function checkPermit(
  raw: unknown,
  token: Address,
  router: Address,
  chainId: number,
  cap: bigint,
  nowS: number,
): { veto: string } | { permit: TypedPermit } {
  const parsed = permitBody.safeParse(raw)
  if (!parsed.success) return { veto: 'permit_invalid' }
  const { domain, types, values } = parsed.data
  const { details, spender, sigDeadline } = values
  if (domain.name !== 'Permit2' || domain.chainId !== chainId || (domain.verifyingContract ?? PERMIT2).toLowerCase() !== PERMIT2.toLowerCase()) {
    return { veto: 'permit_domain_mismatch' }
  }
  const roots = Object.keys(types)
    .filter((name) => name !== 'EIP712Domain')
    .sort()
    .join()
  if (roots !== 'PermitDetails,PermitSingle') return { veto: 'permit_invalid' }
  if (details.token.toLowerCase() !== token.toLowerCase()) return { veto: 'permit_token_mismatch' }
  if (spender.toLowerCase() !== router.toLowerCase()) return { veto: 'permit_spender_mismatch' }
  if (BigInt(details.amount) > cap) return { veto: 'permit_over_cap' }
  const limit = BigInt(nowS + PERMIT_TTL_S)
  if (BigInt(details.expiration) > limit || BigInt(sigDeadline) > limit) return { veto: 'permit_expiry_too_far' }
  return {
    permit: {
      domain: { name: 'Permit2', chainId, verifyingContract: PERMIT2 },
      types: PERMIT_TYPES,
      primaryType: 'PermitSingle',
      message: {
        details: { token, amount: BigInt(details.amount), expiration: BigInt(details.expiration), nonce: BigInt(details.nonce) },
        spender: router,
        sigDeadline: BigInt(sigDeadline),
      },
    },
  }
}

// Only a funds rejection means the tx never entered the pool. A nonce error can follow our own retried send, so it is unknown.
function nodeRejected(err: unknown): boolean {
  return err instanceof BaseError && err.walk((e) => e instanceof InsufficientFundsError) !== null
}

// Logs only a message: viem's full message carries the request body and RPC URL, which can hold an API key.
export function errorSummary(err: unknown): string {
  if (err instanceof BaseError) return err.shortMessage
  return err instanceof Error ? err.name : 'non-error thrown'
}

// Spot price probes: small fixed amounts, so the output reads the pool price, not a size effect.
const PROBE_WETH = 10n ** 15n
const PROBE_USDC = 1_000_000n
const BPS = 10_000n

const usdcUnits = (usd: number): bigint => BigInt(Math.round(usd * 1e6))

// Within maxSlipBps of the plan, both ways (protocol.md rule 6).
function inBand(out: bigint, planUnits: bigint, maxSlipBps: number): boolean {
  const m = BigInt(maxSlipBps)
  return out * BPS >= planUnits * (BPS - m) && out * BPS <= planUnits * (BPS + m)
}

// Largest tolerance (capped at maxSlipBps) whose on-chain floor out*(1-tol) still reaches the plan floor.
function slippageFor(out: bigint, planUnits: bigint, maxSlipBps: number): number {
  const keep = (planUnits * (BPS - BigInt(maxSlipBps)) + out - 1n) / out
  return Math.min(maxSlipBps, Number(BPS - keep))
}

// USDC per WETH as 12-decimal integer units, from the ring's priceOf string.
function scaledPrice(price: string | null): bigint | null {
  const m = /^(\d+)(?:\.(\d{1,12}))?$/.exec(price ?? '')
  if (!m) return null
  const scaled = BigInt(m[1]! + (m[2] ?? '').padEnd(12, '0'))
  return scaled > 0n ? scaled : null
}

// WETH wei worth sizeUsd at the reference price, plus maxSlipBps, rounded down. Input above this is a price below the reference.
function wethCap(planUnits: bigint, refScaled: bigint, maxSlipBps: number): bigint {
  return (planUnits * 10n ** 24n * (BPS + BigInt(maxSlipBps))) / (refScaled * BPS)
}

// WETH wei the USDC plan buys at the reference, rounded down like the exact value check, so an edge quote is not vetoed by the floor.
function wethAt(planUnits: bigint, refScaled: bigint): bigint {
  return (planUnits * 10n ** 24n) / refScaled
}

// UP: the WETH out, valued at the reference, must sit within maxSlipBps of the USDC plan, both ways. Exact, no rounding.
function refUpVeto(out: bigint, planUnits: bigint, refScaled: bigint, maxSlipBps: number): string | null {
  const m = BigInt(maxSlipBps)
  const value = out * refScaled * BPS
  const plan = planUnits * 10n ** 24n
  if (value < plan * (BPS - m)) return 'price_above_reference'
  if (value > plan * (BPS + m)) return 'price_below_reference'
  return null
}

export async function executeSwap(deps: SwapDeps, req: SwapRequest): Promise<SwapResult> {
  if (req.dir === 'FLAT') return { swapTx: null, error: 'flat_no_trade', vetoed: false }
  const { roundId, sizeUsd, maxSlipBps } = req
  const dir = req.dir
  const up = dir === 'UP'
  const tokenIn = up ? deps.usdc : deps.weth
  const deadline = deps.now() + DEADLINE_MS
  const left = () => deadline - deps.now()
  const planUnits = usdcUnits(sizeUsd)
  // Any broadcast, approval included: a failure after it is an unknown outcome, not a route error.
  let broadcasted = false
  // Only the swap hash is reported; an approval hash is never returned as the swap.
  let swapHash: Hex | null = null

  const ledger = async (label: string, write: () => Promise<unknown>): Promise<void> => {
    try {
      await write()
    } catch (err) {
      deps.log.error('ledger write failed', { roundId, label, error: errorSummary(err) })
    }
  }

  const veto = async (reason: string): Promise<SwapResult> => {
    await ledger('veto', () => deps.recordVeto({ reason, sizeUsd, roundId }))
    return { swapTx: null, error: reason, vetoed: true }
  }

  const quoteAt = async (amountIn: bigint, slippageBps: number): Promise<Quote> => {
    let quote: Quote
    try {
      quote = await deps.uniswap.quote(
        { chainId: deps.chainId, direction: dir, amountIn: amountIn.toString(), slippageTolerance: slippageBps / 100, permitAmount: 'EXACT' },
        { priority: 'score' },
      )
    } catch (err) {
      const noRoute = err instanceof UniswapError && err.code === 'NO_ROUTE'
      throw new Stop(noRoute ? 'no_route' : 'quote_failed')
    }
    if (quote.chainId !== deps.chainId) throw new Stop('chain_mismatch')
    return quote
  }

  // usd is the size being swapped (the quoted USDC out), or null for an approval, which moves no value.
  const broadcast = async (tx: TxRequest, stop: string, usd: number | null): Promise<{ hash: Hex; receipt: Receipt }> => {
    if (left() <= 0) throw new Stop('quote_failed')
    let raw: Hex
    try {
      raw = await deps.wallet.signTransaction(tx)
    } catch {
      throw new Stop(stop)
    }
    const hash = keccak256(raw)
    // Counted before the send, so a send that times out after the node took the tx is still counted.
    if (usd !== null) await deps.addDailySpend(usd)
    broadcasted = true
    try {
      await deps.wallet.sendRawTransaction(raw)
    } catch (err) {
      if (nodeRejected(err)) throw new Stop(usd !== null ? 'broadcast_rejected' : 'approval_failed')
      if (usd !== null) swapHash = hash
      throw err
    }
    if (usd !== null) swapHash = hash
    const receipt = await deps.waitForReceipt(hash, left())
    await ledger('gas', () =>
      deps.recordGas({ roundId, amountWei: (receipt.gasUsed * receipt.effectiveGasPrice).toString(), tx: hash }),
    )
    return { hash, receipt }
  }

  try {
    const check = await deps.enforce({ roundId, sizeUsd, maxSlipBps })
    if (!check.allow) return veto(check.reason)

    const router = ROUTERS[deps.chainId]
    if (!router) throw new Stop('chain_mismatch')

    // The reference is independent of the pool, so the pool cannot move the WETH cap (DOWN) or the WETH value check (UP).
    const ref = scaledPrice(deps.referencePrice())
    if (ref === null) return veto('no_reference_price')

    // DOWN sizes the WETH input from a probe and caps it. UP's USDC input is the plan itself, so the probe judges the WETH out.
    let amountIn: bigint
    let cap: bigint
    if (up) {
      const probe = await quoteAt(PROBE_USDC, maxSlipBps)
      const reason = refUpVeto(BigInt(probe.amountOut), PROBE_USDC, ref, maxSlipBps)
      if (reason) return veto(reason)
      amountIn = planUnits
      cap = planUnits
    } else {
      // shortcut: linear in the probe price, so price impact at large sizes is left to the band veto; upgrade if sizes grow.
      const probe = await quoteAt(PROBE_WETH, maxSlipBps)
      amountIn = (planUnits * PROBE_WETH) / BigInt(probe.amountOut)
      cap = wethCap(planUnits, ref, maxSlipBps)
      if (amountIn > cap) return veto('price_below_reference')
    }
    if (amountIn <= 0n) throw new Stop('quote_failed')

    let approval: unknown
    try {
      const res = z.object({ approval: z.unknown().nullable().optional() }).parse(
        await deps.uniswap.checkApproval({
          walletAddress: deps.wallet.address,
          token: tokenIn,
          amount: amountIn.toString(),
          chainId: deps.chainId,
        }),
      )
      approval = res.approval
    } catch {
      throw new Stop('approval_failed')
    }
    if (approval) {
      const mismatch = apiApprovalVeto(approval, tokenIn, deps.chainId)
      if (mismatch) return veto(mismatch)
      const { receipt } = await broadcast(approveTx(tokenIn, amountIn), 'approval_failed', null)
      if (receipt.status === 'reverted') return { swapTx: null, error: 'approval_failed', vetoed: false }
    }

    // What the pool must deliver: the USDC plan for DOWN, the USDC plan valued in WETH at the reference for UP.
    const target = up ? wethAt(planUnits, ref) : planUnits
    const judge = (out: bigint): string | null => {
      if (up) return refUpVeto(out, planUnits, ref, maxSlipBps)
      return inBand(out, planUnits, maxSlipBps) ? null : 'slippage_too_high'
    }

    let quote = await quoteAt(amountIn, maxSlipBps)
    const first = judge(BigInt(quote.amountOut))
    if (first) return veto(first)
    // The first quote's floor can sit below the plan floor, so the on-chain tolerance is tightened and quoted again.
    const tol = slippageFor(BigInt(quote.amountOut), target, maxSlipBps)
    if (tol < maxSlipBps) quote = await quoteAt(amountIn, tol)

    // The final quote can differ from the probe, so its input is checked again before anything is signed.
    if (!/^\d+$/.test(quote.amountIn)) throw new Stop('quote_failed')
    if (up) {
      if (quote.amountIn !== amountIn.toString()) throw new Stop('quote_failed')
    } else if (BigInt(quote.amountIn) > cap) {
      return veto('price_below_reference')
    }

    const out = BigInt(quote.amountOut)
    const judged = judge(out)
    if (judged) return veto(judged)
    const slippage = slippageJson.safeParse(quote.raw)
    const floorHolds = out * (BPS - BigInt(tol)) >= target * (BPS - BigInt(maxSlipBps))
    if (!slippage.success || slippage.data.quote.slippage > tol / 100 || !floorHolds) {
      return veto('slippage_too_high')
    }

    let signature: Hex | undefined
    let permitData: Json | undefined
    if (quote.raw.permitData) {
      const checked = checkPermit(quote.raw.permitData, tokenIn, router, deps.chainId, cap, Math.floor(deps.now() / 1000))
      if ('veto' in checked) return veto(checked.veto)
      try {
        signature = await deps.wallet.signTypedData(checked.permit)
        permitData = quote.raw.permitData as Json
      } catch {
        throw new Stop('sign_failed')
      }
    }

    let built: Json
    try {
      built = await deps.uniswap.swap({ quote: quote.raw.quote as Json, signature, permitData })
    } catch {
      throw new Stop('quote_failed')
    }
    const tx = toTx(built.swap, router, deps.wallet.address, 'quote_failed', deps.chainId)
    // The spend is the USD size: the USDC received on DOWN, the USDC sent on UP.
    const { hash, receipt } = await broadcast(tx, 'sign_failed', Number(up ? planUnits : out) / 1e6)
    if (receipt.status === 'reverted') return { swapTx: null, error: 'reverted', vetoed: false }
    return { swapTx: hash, error: null, vetoed: false }
  } catch (err) {
    deps.log.error('swap stopped', { roundId, error: errorSummary(err) })
    if (swapHash) return { swapTx: swapHash, error: 'swap_outcome_unknown', vetoed: false }
    if (err instanceof Stop) return { swapTx: null, error: err.code, vetoed: false }
    if (broadcasted) return { swapTx: null, error: 'swap_outcome_unknown', vetoed: false }
    return { swapTx: null, error: 'sign_failed', vetoed: false }
  }
}
