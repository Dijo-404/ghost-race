// HashPack through Hedera WalletConnect, used to sign x402 entry fees and fortunes. It signs only and never executes.

import SignClient from '@walletconnect/sign-client'
import { AccountId, Hbar, Transaction, TransactionId, TransferTransaction } from '@hashgraph/sdk'
import type { Accepted, PaymentRequirements } from './pay'
import { env } from './env'

export type WalletSession = {
  accountId: string
}

export type WalletState =
  | { status: 'disconnected' }
  | { status: 'connecting' }
  | { status: 'connected'; accountId: string }

export class WalletError extends Error {
  readonly code: 'cancelled' | 'unreachable'

  constructor(code: 'cancelled' | 'unreachable') {
    super(code)
    this.name = 'WalletError'
    this.code = code
  }
}

const CHAIN = 'hedera:testnet'
const SIGN_METHOD = 'hedera_signTransaction'
// shortcut: fixed testnet node for the frozen transfer, upgrade when the facilitator's node list is confirmed
const NODE = '0.0.3'

let state: WalletState = { status: 'disconnected' }
let client: Promise<SignClient> | undefined
let topic: string | undefined
const stateListeners = new Set<(s: WalletState) => void>()
const pairingListeners = new Set<(uri: string) => void>()

function setState(next: WalletState) {
  state = next
  for (const listener of stateListeners) listener(state)
}

export function subscribeWallet(listener: (s: WalletState) => void): () => void {
  stateListeners.add(listener)
  listener(state)
  return () => {
    stateListeners.delete(listener)
  }
}

// The pairing URI is what the wallet scans or opens; the onboarding screen shows it.
export function subscribePairing(listener: (uri: string) => void): () => void {
  pairingListeners.add(listener)
  return () => {
    pairingListeners.delete(listener)
  }
}

function getClient(): Promise<SignClient> {
  client ??= SignClient.init({
    projectId: env.walletConnectProjectId,
    metadata: {
      name: 'Ghost Race',
      description: 'Pick the direction a ghost trader will miss.',
      url: window.location.origin,
      icons: [],
    },
  }).then((sc) => {
    sc.on('session_delete', (e) => forget(e.topic))
    sc.on('session_expire', (e) => forget(e.topic))
    return sc
  }, (err: unknown) => {
    client = undefined
    throw err
  })
  return client
}

// Drops the session when the wallet ends it, so the next payment pairs again.
function forget(deleted: string) {
  if (topic !== deleted) return
  topic = undefined
  setState({ status: 'disconnected' })
}

function sessionExists(sc: SignClient, t: string): boolean {
  try {
    sc.session.get(t)
    return true
  } catch {
    return false
  }
}

function toWalletError(err: unknown): WalletError {
  if (err instanceof WalletError) return err
  const message = err instanceof Error ? err.message : ''
  return new WalletError(/reject|denied|cancel/i.test(message) ? 'cancelled' : 'unreachable')
}

export async function connectWallet(): Promise<WalletSession> {
  if (!env.walletConnectProjectId) throw new WalletError('unreachable')
  if (state.status === 'connected') return { accountId: state.accountId }
  setState({ status: 'connecting' })
  try {
    const sc = await getClient()
    const { uri, approval } = await sc.connect({
      requiredNamespaces: {
        hedera: { chains: [CHAIN], methods: [SIGN_METHOD], events: [] },
      },
    })
    if (uri) for (const listener of pairingListeners) listener(uri)
    const session = await approval()
    const accountId = session.namespaces.hedera?.accounts[0]?.split(':').pop()
    if (!accountId) throw new WalletError('unreachable')
    topic = session.topic
    setState({ status: 'connected', accountId })
    return { accountId }
  } catch (err) {
    setState({ status: 'disconnected' })
    throw toWalletError(err)
  }
}

export async function disconnectWallet(): Promise<void> {
  const sc = client
  const current = topic
  topic = undefined
  setState({ status: 'disconnected' })
  if (!sc || !current) return
  await (await sc).disconnect({ topic: current, reason: { code: 6000, message: 'User disconnected' } })
}

export function getWalletSession(): WalletSession | null {
  return state.status === 'connected' ? { accountId: state.accountId } : null
}

// The payer's debit and payTo's credit are the only nonzero legs; the transaction ID account is the fee payer.
export function buildTransfer(payer: string, accepted: Accepted): TransferTransaction {
  const amount = Hbar.fromTinybars(accepted.amount)
  return new TransferTransaction()
    .setTransactionId(TransactionId.generate(AccountId.fromString(accepted.extra.feePayer)))
    .setNodeAccountIds([AccountId.fromString(NODE)])
    .addHbarTransfer(AccountId.fromString(payer), amount.negated())
    .addHbarTransfer(AccountId.fromString(accepted.payTo), amount)
    .freeze()
}

// Refuses signed bytes that do not decode to exactly the requested transfer, so a wallet cannot change amount or payee.
export function checkTransfer(signed: Uint8Array, payer: string, accepted: Accepted): void {
  const tx = Transaction.fromBytes(signed)
  if (!(tx instanceof TransferTransaction)) throw new Error('The wallet changed the payment: not a transfer.')
  if (tx.transactionId?.accountId?.toString() !== accepted.extra.feePayer) {
    throw new Error('The wallet changed the payment: wrong transaction account.')
  }
  if (tx.tokenTransfers.size > 0 || tx.nftTransfers.size > 0) {
    throw new Error('The wallet changed the payment: token or NFT transfers added.')
  }
  if (accepted.extra.feePayer === payer || accepted.extra.feePayer === accepted.payTo) {
    throw new Error('The wallet changed the payment: the fee payer moves HBAR.')
  }
  const legs = tx.hbarTransfersList.map((t) => ({ id: t.accountId.toString(), tiny: BigInt(t.amount.toTinybars().toString()) }))
  const want = BigInt(accepted.amount)
  const expected = new Map([
    [payer, -want],
    [accepted.payTo, want],
  ])
  const same =
    legs.length === 2 &&
    expected.size === 2 &&
    new Set(legs.map((l) => l.id)).size === 2 &&
    legs.every((l) => expected.get(l.id) === l.tiny)
  if (!same) throw new Error('The wallet changed the payment: amount or payee differs from the requirement.')
}

// shortcut: HashPack's hedera_signTransaction reply ({ signatureMap }) cannot be decoded here, since the SDK's protobuf types are not exported and @hiero-ledger/proto is not a dependency. Until that lands, HashPack is not asked to sign, so no payment is requested that cannot be verified.
export async function signTransfer(_req: PaymentRequirements): Promise<string> {
  if (state.status !== 'connected' || !topic) throw new WalletError('unreachable')
  const current = topic
  let sc: SignClient | undefined
  try {
    sc = await getClient()
    if (!sessionExists(sc, current)) throw new WalletError('unreachable')
  } catch (err) {
    if (sc && !sessionExists(sc, current)) forget(current)
    throw toWalletError(err)
  }
  throw new Error('HashPack signing is not available yet. No payment was requested.')
}

