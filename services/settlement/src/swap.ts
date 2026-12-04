import type { Address, Hex } from 'viem'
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
    sendTransaction: (tx: TxRequest) => Promise<Hex>
    signTypedData: (permit: TypedPermit) => Promise<Hex>
  }
  waitForReceipt: (hash: Hex) => Promise<Receipt>
  chainId: number
  weth: Address
  latestPriceUsd: () => number | null
  enforce: (req: { roundId: string; sizeUsd: number; maxSlipBps: number }) => Promise<Check>
  addDailySpend: (sizeUsd: number) => Promise<void>
  recordVeto: (event: { reason: string; sizeUsd: number; roundId: string }) => Promise<unknown>
  recordGas: (event: { roundId: string; amountWei: string; tx: Hex }) => Promise<unknown>
  log: Logger
}

// Failure before any broadcast; the code is the route error string.
class Stop extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

const ADDRESS = /^0x[0-9a-fA-F]{40}$/
const HEX = /^0x[0-9a-fA-F]*$/
const txJson = z.looseObject({
  to: z.string().regex(ADDRESS),
  data: z.string().regex(HEX),
  value: z
    .string()
    .regex(/^(0x[0-9a-fA-F]+|\d+)$/)
    .optional(),
})
const permitJson = z.looseObject({
  domain: z.record(z.string(), z.unknown()),
  types: z.record(z.string(), z.array(z.looseObject({ name: z.string(), type: z.string() }))),
  values: z.record(z.string(), z.unknown()),
})

function toTx(raw: unknown): TxRequest {
  const tx = txJson.parse(raw)
  return { to: tx.to as Address, data: tx.data as Hex, value: BigInt(tx.value ?? 0) }
}

// The primary type is the one no other struct references.
function toPermit(raw: unknown): TypedPermit {
  const permit = permitJson.parse(raw)
  const names = Object.keys(permit.types).filter((name) => name !== 'EIP712Domain')
  const referenced = new Set(names.flatMap((name) => (permit.types[name] ?? []).map((field) => field.type)))
  const roots = names.filter((name) => !referenced.has(name))
  if (roots.length !== 1) throw new Error('permit data has no single primary type')
  return { domain: permit.domain, types: permit.types, primaryType: roots[0]!, message: permit.values }
}

function wethAmount(sizeUsd: number, priceUsd: number): string {
  return BigInt(Math.round((sizeUsd / priceUsd) * 1e18)).toString()
}

export async function executeSwap(deps: SwapDeps, req: SwapRequest): Promise<SwapResult> {
  if (req.dir === 'FLAT') return { swapTx: null, error: 'flat_no_trade', vetoed: false }
  const { roundId, sizeUsd, maxSlipBps } = req
  let spent = false
  // Set from broadcast until the receipt lands: an unknown outcome reports this hash.
  let inFlight: Hex | null = null

  const ledger = async (label: string, write: () => Promise<unknown>): Promise<void> => {
    try {
      await write()
    } catch (err) {
      deps.log.error('ledger write failed', { roundId, label, error: String(err) })
    }
  }

  const broadcast = async (tx: TxRequest, stop: string): Promise<{ hash: Hex; receipt: Receipt }> => {
    let hash: Hex
    try {
      hash = await deps.wallet.sendTransaction(tx)
    } catch {
      throw new Stop(stop)
    }
    inFlight = hash
    if (!spent) {
      spent = true
      await deps.addDailySpend(sizeUsd)
    }
    const receipt = await deps.waitForReceipt(hash)
    await ledger('gas', () =>
      deps.recordGas({ roundId, amountWei: (receipt.gasUsed * receipt.effectiveGasPrice).toString(), tx: hash }),
    )
    inFlight = null
    return { hash, receipt }
  }

  try {
    const check = await deps.enforce({ roundId, sizeUsd, maxSlipBps })
    if (!check.allow) {
      await ledger('veto', () => deps.recordVeto({ reason: check.reason, sizeUsd, roundId }))
      return { swapTx: null, error: check.reason, vetoed: true }
    }

    const price = deps.latestPriceUsd()
    if (price === null || !(price > 0)) throw new Stop('quote_failed')
    const amountIn = wethAmount(sizeUsd, price)

    let approval: unknown
    try {
      const res = z.object({ approval: txJson.nullable().optional() }).parse(
        await deps.uniswap.checkApproval({
          walletAddress: deps.wallet.address,
          token: deps.weth,
          amount: amountIn,
          chainId: deps.chainId,
        }),
      )
      approval = res.approval
    } catch {
      throw new Stop('approval_failed')
    }
    if (approval) {
      const { receipt } = await broadcast(toTx(approval), 'approval_failed')
      if (receipt.status === 'reverted') return { swapTx: null, error: 'approval_failed', vetoed: false }
    }

    let quote: Quote
    try {
      quote = await deps.uniswap.quote({ chainId: deps.chainId, amountIn }, { priority: 'score' })
    } catch (err) {
      const noRoute = err instanceof UniswapError && err.code === 'NO_ROUTE'
      throw new Stop(noRoute ? 'no_route' : 'quote_failed')
    }
    if (quote.chainId !== deps.chainId) return { swapTx: null, error: 'chain_mismatch', vetoed: false }

    let signature: Hex | undefined
    let permitData: Json | undefined
    if (quote.raw.permitData) {
      try {
        const permit = toPermit(quote.raw.permitData)
        signature = await deps.wallet.signTypedData(permit)
        permitData = quote.raw.permitData as Json
      } catch {
        throw new Stop('sign_failed')
      }
    }

    let tx: TxRequest
    try {
      const built = await deps.uniswap.swap({ quote: quote.raw.quote as Json, signature, permitData })
      tx = toTx(built.swap)
    } catch {
      throw new Stop('quote_failed')
    }
    const { hash, receipt } = await broadcast(tx, 'sign_failed')
    if (receipt.status === 'reverted') return { swapTx: null, error: 'reverted', vetoed: false }
    return { swapTx: hash, error: null, vetoed: false }
  } catch (err) {
    deps.log.error('swap stopped', { roundId, error: String(err) })
    if (inFlight) return { swapTx: inFlight, error: 'swap_outcome_unknown', vetoed: false }
    return { swapTx: null, error: err instanceof Stop ? err.code : 'sign_failed', vetoed: false }
  }
}
