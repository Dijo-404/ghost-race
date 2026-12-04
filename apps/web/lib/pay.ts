// Pays x402 entry fees and fortunes: probe for the 402, pay through HashPack (or the server payer), retry once with X-PAYMENT.

import { ApiError, createFortune, pickRound } from './api'
import type { FortuneCreated, PickRequest, PickResponse } from './api.types'
import { connectWallet, transferHbar, WalletError } from './wallet'

export type PayStep = 'connecting' | 'signing' | 'settling' | 'settled' | 'failed'

export type PayState = { step: PayStep; message: string | null }

export type PaymentRequirements = {
  scheme: 'exact'
  network: string
  asset: 'HBAR'
  payTo: string
  maxAmountRequired: string
  resource: string
  maxTimeoutSeconds: number
}

export type PayDeps = {
  pickRound: typeof pickRound
  createFortune: typeof createFortune
  connectWallet: typeof connectWallet
  transferHbar(req: PaymentRequirements): Promise<string>
  serverPay(req: PaymentRequirements): Promise<string>
}

// shortcut: placeholder network until #31 confirms the Hedera network ID and payload, then update docs/contracts/api.md
const NETWORK = 'hedera-testnet'

// Server payer route (#78) is not built yet, so this fails closed until it lands.
const DEFAULT_DEPS: PayDeps = {
  pickRound,
  createFortune,
  connectWallet,
  transferHbar,
  serverPay: async () => {
    throw new Error('The server payer is not available yet.')
  },
}

// Spec risk table: if the browser wallet flow fails, the demo pays from a server-side payer.
export const SERVER_PAYER_FALLBACK = process.env.NEXT_PUBLIC_PAYER_MODE === 'server'

// shortcut: 10 HBAR cap above the 0.5 and 0.25 HBAR fees, upgrade when the API sends its own fee limit
const MAX_TINYBAR = 1_000_000_000n

const MESSAGES = {
  notSettled: "Payment didn't settle, your entry wasn't taken. Try again.",
  paidNotSettled: "Payment didn't settle and the HBAR may have left your wallet. Check HashPack before you try again.",
  paidUnconfirmed: 'The payment was sent but the API could not confirm it. Do not pay again. Check HashPack first.',
  refused: 'The payment request was refused. Nothing was charged.',
  closed: 'The entry window closed. Wait for the next round.',
  replayed: 'This payment was already used. Start the pick again.',
  cancelled: 'You cancelled the payment in HashPack. Nothing was charged.',
  unreachable: 'Could not reach the wallet. Open HashPack and try again.',
} as const

export function buildPaymentHeader(txId: string): string {
  return btoa(
    JSON.stringify({ x402Version: 1, scheme: 'exact', network: NETWORK, payload: { transaction: txId } }),
  )
}

export function payEntry(
  roundId: string,
  body: PickRequest,
  onState?: (s: PayState) => void,
  deps?: Partial<PayDeps>,
): Promise<PickResponse> {
  const d = { ...DEFAULT_DEPS, ...deps }
  return pay((header) => d.pickRound(roundId, body, header), onState, d)
}

export function payFortune(
  horizon?: 'speed',
  onState?: (s: PayState) => void,
  deps?: Partial<PayDeps>,
): Promise<FortuneCreated> {
  const d = { ...DEFAULT_DEPS, ...deps }
  return pay((header) => d.createFortune(horizon ? { horizon } : undefined, header), onState, d)
}

async function pay<T>(
  send: (header?: string) => Promise<T>,
  onState: ((s: PayState) => void) | undefined,
  d: PayDeps,
): Promise<T> {
  const report = (step: PayStep, message: string | null = null) => onState?.({ step, message })
  const fail = (err: unknown): never => {
    report('failed', messageFor(err))
    throw err
  }

  let req: PaymentRequirements
  try {
    const res = await send()
    report('settled')
    return res
  } catch (err) {
    if (!(err instanceof ApiError) || err.status !== 402) return fail(err)
    const parsed = requirementsFrom(err.body)
    if (!parsed) return fail(new Error(MESSAGES.refused))
    req = parsed
  }

  let txId: string
  try {
    if (SERVER_PAYER_FALLBACK) {
      report('signing')
      txId = await d.serverPay(req)
    } else {
      report('connecting')
      await d.connectWallet()
      report('signing')
      txId = await d.transferHbar(req)
    }
  } catch (err) {
    return fail(err)
  }

  report('settling')
  try {
    const res = await send(buildPaymentHeader(txId))
    report('settled')
    return res
  } catch (err) {
    report('failed', paidMessageFor(err))
    throw err
  }
}

function requirementsFrom(body: unknown): PaymentRequirements | null {
  const accepts = body && typeof body === 'object' && 'accepts' in body ? body.accepts : undefined
  const req = Array.isArray(accepts) ? (accepts[0] as Partial<PaymentRequirements> | undefined) : undefined
  if (!req || req.scheme !== 'exact' || req.asset !== 'HBAR' || req.network !== NETWORK) return null
  if (typeof req.payTo !== 'string' || !/^0\.0\.\d+$/.test(req.payTo)) return null
  if (typeof req.maxAmountRequired !== 'string' || !/^\d+$/.test(req.maxAmountRequired)) return null
  const amount = BigInt(req.maxAmountRequired)
  if (amount <= 0n || amount > MAX_TINYBAR) return null
  return req as PaymentRequirements
}

function messageFor(err: unknown): string {
  if (err instanceof WalletError) return err.code === 'cancelled' ? MESSAGES.cancelled : MESSAGES.unreachable
  if (err instanceof ApiError) {
    if (err.code === 'PAYMENT_NOT_SETTLED' || err.status === 402) return MESSAGES.notSettled
    if (err.code === 'ENTRY_CLOSED') return MESSAGES.closed
    if (err.code === 'PAYMENT_REPLAYED') return MESSAGES.replayed
    return `${err.message} ${err.hint}`
  }
  return err instanceof Error ? err.message : 'Payment failed.'
}

// Used once HBAR has left the wallet, so the message must not say nothing was taken.
function paidMessageFor(err: unknown): string {
  if (err instanceof ApiError && (err.status === 0 || err.status >= 500)) return MESSAGES.paidUnconfirmed
  if (err instanceof ApiError && (err.code === 'PAYMENT_NOT_SETTLED' || err.status === 402)) return MESSAGES.paidNotSettled
  return messageFor(err)
}
