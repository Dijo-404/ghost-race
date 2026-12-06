// Pays x402 v2 entry fees and fortunes: probe for the 402, sign the transfer in HashPack (or the server payer), retry once with PAYMENT-SIGNATURE.

import { ApiError, createFortune, pickRound } from './api'
import type { FortuneCreated, PickRequest, PickResponse } from './api.types'
import { connectWallet, signTransfer, WalletError } from './wallet'

export type PayStep = 'connecting' | 'signing' | 'settling' | 'settled' | 'failed'

// notTaken: the retry was answered 402 or PAYMENT_NOT_SETTLED, so no HBAR left the wallet.
export type PayState = { step: PayStep; message: string | null; notTaken?: boolean }

export type Accepted = {
  scheme: 'exact'
  network: string
  asset: string
  amount: string
  payTo: string
  maxTimeoutSeconds: number
  extra: { feePayer: string }
}

export type PaymentRequirements = {
  x402Version: 2
  resource: { url: string }
  accepted: Accepted
}

export type PayDeps = {
  pickRound: typeof pickRound
  createFortune: typeof createFortune
  connectWallet: typeof connectWallet
  signPayment(req: PaymentRequirements, payer: string): Promise<string>
  serverPay(req: PaymentRequirements): Promise<string>
}

export const NETWORK = 'hedera:testnet'
const HBAR_ASSET = '0.0.0'

// Server payer route (#78) is not built yet, so this fails closed until it lands.
const DEFAULT_DEPS: PayDeps = {
  pickRound,
  createFortune,
  connectWallet,
  signPayment: signTransfer,
  serverPay: async () => {
    throw new Error('The server payer is not available yet.')
  },
}

// Spec risk table: if the browser wallet flow fails, the demo pays from a server-side payer.
export const SERVER_PAYER_FALLBACK = process.env.NEXT_PUBLIC_PAYER_MODE === 'server'

// shortcut: 10 HBAR cap above the 0.5 and 0.25 HBAR fees, upgrade when the API sends its own fee limit
const MAX_TINYBAR = 1_000_000_000n

export const NOT_SETTLED_MESSAGE = "Payment didn't settle, your entry wasn't taken. Try again."

const MESSAGES = {
  notSettled: NOT_SETTLED_MESSAGE,
  paidUnconfirmed: 'The payment was sent but the API could not confirm it. Do not pay again. Check HashPack first.',
  refused: 'The payment request was refused. Nothing was charged.',
  closed: 'The entry window closed. Wait for the next round.',
  replayed: 'This payment was already used. Start the pick again.',
  cancelled: 'You cancelled the payment in HashPack. Nothing was charged.',
  unreachable: 'Could not reach the wallet. Open HashPack and try again.',
} as const

// The signed transaction is the base64 of the Hedera transaction bytes, as the scheme spec requires.
export function buildPaymentHeader(transaction: string, req: PaymentRequirements): string {
  return btoa(
    JSON.stringify({
      x402Version: 2,
      resource: req.resource,
      accepted: req.accepted,
      payload: { transaction },
    }),
  )
}

export function payEntry(
  roundId: string,
  body: PickRequest,
  onState?: (s: PayState) => void,
  deps?: Partial<PayDeps>,
): Promise<PickResponse> {
  const d = { ...DEFAULT_DEPS, ...deps }
  return pay((header) => d.pickRound(roundId, body, header), onState, d, body.player)
}

export function payFortune(
  horizon?: 'speed',
  onState?: (s: PayState) => void,
  deps?: Partial<PayDeps>,
): Promise<FortuneCreated> {
  const d = { ...DEFAULT_DEPS, ...deps }
  return pay((header) => d.createFortune(horizon ? { horizon } : undefined, header), onState, d)
}

// expectedPayer: the account the pick was made for; a different connected wallet must not pay it.
async function pay<T>(
  send: (header?: string) => Promise<T>,
  onState: ((s: PayState) => void) | undefined,
  d: PayDeps,
  expectedPayer?: string,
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

  let transaction: string
  try {
    if (process.env.NEXT_PUBLIC_USE_MOCK === 'true') {
      report('signing')
      transaction = btoa('mock transaction')
    } else if (SERVER_PAYER_FALLBACK) {
      report('signing')
      transaction = await d.serverPay(req)
    } else {
      report('connecting')
      const session = await d.connectWallet()
      if (expectedPayer && session.accountId !== expectedPayer) {
        throw new Error(`The connected wallet is ${session.accountId}. Connect ${expectedPayer} and pick again.`)
      }
      report('signing')
      transaction = await d.signPayment(req, session.accountId)
    }
  } catch (err) {
    return fail(err)
  }

  report('settling')
  try {
    const res = await send(buildPaymentHeader(transaction, req))
    report('settled')
    return res
  } catch (err) {
    const notTaken = err instanceof ApiError && (err.status === 402 || err.code === 'PAYMENT_NOT_SETTLED')
    onState?.({ step: 'failed', message: paidMessageFor(err), ...(notTaken && { notTaken }) })
    throw err
  }
}

// Only x402 v2 on hedera:testnet with a HBAR exact amount; a v1 body (maxAmountRequired, x402Version 1) is refused.
export function requirementsFrom(body: unknown): PaymentRequirements | null {
  if (!body || typeof body !== 'object') return null
  const b = body as { x402Version?: unknown; resource?: unknown; accepts?: unknown }
  if (b.x402Version !== 2) return null
  if (typeof b.resource !== 'object' || b.resource === null) return null
  const url = (b.resource as { url?: unknown }).url
  if (typeof url !== 'string') return null
  const accepts = Array.isArray(b.accepts) ? (b.accepts[0] as Partial<Accepted> | undefined) : undefined
  if (!accepts || accepts.scheme !== 'exact' || accepts.network !== NETWORK || accepts.asset !== HBAR_ASSET) return null
  if (typeof accepts.payTo !== 'string' || !/^0\.0\.\d+$/.test(accepts.payTo)) return null
  if (typeof accepts.amount !== 'string' || !/^\d+$/.test(accepts.amount)) return null
  const amount = BigInt(accepts.amount)
  if (amount <= 0n || amount > MAX_TINYBAR) return null
  if (typeof accepts.maxTimeoutSeconds !== 'number') return null
  const feePayer = accepts.extra?.feePayer
  if (typeof feePayer !== 'string' || !/^0\.0\.\d+$/.test(feePayer)) return null
  return {
    x402Version: 2,
    resource: { url },
    accepted: {
      scheme: 'exact',
      network: NETWORK,
      asset: HBAR_ASSET,
      amount: accepts.amount,
      payTo: accepts.payTo,
      maxTimeoutSeconds: accepts.maxTimeoutSeconds,
      extra: { feePayer },
    },
  }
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

// Used once the signed payment was sent, so the message must not say nothing was taken.
function paidMessageFor(err: unknown): string {
  if (err instanceof ApiError && (err.status === 0 || err.status >= 500)) return MESSAGES.paidUnconfirmed
  return messageFor(err)
}
