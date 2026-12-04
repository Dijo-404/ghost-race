// HashPack through Hedera WalletConnect, used to sign x402 entry fees and fortunes. It signs only and never executes.

import SignClient from '@walletconnect/sign-client'
import { proto } from '@hiero-ledger/proto'
import { AccountId, Hbar, PublicKey, Transaction, TransactionId, TransferTransaction } from '@hashgraph/sdk'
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

export type TransferDeps = {
  sign(transactionBody: string): Promise<unknown>
  payerKey(): Promise<PublicKey>
}

// The wallet signs one node's TransactionBody (base64). Its signature is checked against the payer key before the transfer is returned.
export async function signWith(req: PaymentRequirements, payer: string, deps: TransferDeps): Promise<string> {
  const body = transactionBody(buildTransfer(payer, req.accepted))
  let reply: unknown
  try {
    reply = await deps.sign(toBase64(body))
  } catch (err) {
    throw toWalletError(err)
  }
  const { sigPair } = signatureMapFrom(reply)
  const key = await deps.payerKey()
  if (sigPair.length === 0 || !sigPair.every((pair) => verifies(key, body, pair))) {
    throw new Error('The wallet signature does not match the payer account. No payment was sent.')
  }
  const signed = proto.TransactionList.encode({
    transactionList: [{ signedTransactionBytes: proto.SignedTransaction.encode({ bodyBytes: body, sigMap: { sigPair } }).finish() }],
  }).finish()
  checkTransfer(signed, payer, req.accepted)
  return toBase64(signed)
}

// shortcut: fixed testnet node 0.0.3 and the SDK default valid duration (120 s); the facilitator's node list and window are unconfirmed, upgrade when they are
export async function signTransfer(req: PaymentRequirements): Promise<string> {
  if (state.status !== 'connected' || !topic) throw new WalletError('unreachable')
  const current = topic
  const payer = state.accountId
  const sc = await getClient().catch((err: unknown) => {
    throw toWalletError(err)
  })
  if (!sessionExists(sc, current)) {
    forget(current)
    throw new WalletError('unreachable')
  }
  return signWith(req, payer, {
    sign: (body) =>
      sc.request<unknown>({
        topic: current,
        chainId: CHAIN,
        request: { method: SIGN_METHOD, params: { signerAccountId: `${CHAIN}:${payer}`, transactionBody: body } },
      }),
    payerKey: () => fetchPayerKey(payer),
  })
}

// The Mirror Node key is the only source of the payer's public key here; the wallet never returns it.
export async function fetchPayerKey(payer: string, fetcher: typeof fetch = fetch): Promise<PublicKey> {
  if (!/^0\.0\.\d+$/.test(payer)) throw new Error('The wallet account ID is not valid.')
  const res = await fetcher(`${env.mirrorUrl}/api/v1/accounts/${payer}`, { redirect: 'error' })
  if (!res.ok) throw new Error(`Mirror Node did not answer (HTTP ${res.status}). Try again.`)
  const key = ((await res.json()) as { key?: { _type?: unknown; key?: unknown } | null }).key
  if (typeof key?.key !== 'string') throw new Error('The Mirror Node sent no payer key.')
  if (key._type === 'ED25519') return PublicKey.fromStringED25519(key.key)
  if (key._type === 'ECDSA_SECP256K1') return PublicKey.fromStringECDSA(key.key)
  throw new Error('The payer key type is not supported.')
}

function transactionBody(tx: Transaction): Uint8Array {
  const list = proto.TransactionList.decode(tx.toBytes())
  const signed = list.transactionList.length === 1 ? list.transactionList[0]?.signedTransactionBytes : null
  if (!signed) throw new Error('The transfer is not frozen for one node.')
  const body = proto.SignedTransaction.decode(signed).bodyBytes
  if (!body || body.length === 0) throw new Error('The transfer has no body.')
  return body
}

function signatureMapFrom(reply: unknown): proto.SignatureMap {
  const map = (reply as { signatureMap?: unknown } | null)?.signatureMap
  if (typeof map !== 'string') throw new Error('The wallet returned no signed transaction.')
  try {
    return proto.SignatureMap.decode(fromBase64(map))
  } catch {
    throw new Error('The wallet returned no signed transaction.')
  }
}

function verifies(key: PublicKey, body: Uint8Array, pair: proto.ISignaturePair): boolean {
  const sig = pair.ed25519 ?? pair.ECDSASecp256k1
  if (!sig) return false
  try {
    return key.verify(body, sig)
  } catch {
    return false
  }
}

function toBase64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
}

function fromBase64(text: string): Uint8Array {
  return Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
}
