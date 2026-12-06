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
const HASHPACK_EXTENSION_ID = 'gjagmgiddbbciopjhllkdnddhcglnemk'
// shortcut: fixed testnet node for the frozen transfer, upgrade when the facilitator's node list is confirmed
const NODE = '0.0.3'
// The relay keeps a proposal far longer; past this the page stops waiting and drops any late approval.
const PAIR_TIMEOUT_MS = 120_000
const DISCONNECT_REASON = { code: 6000, message: 'User disconnected' }

let state: WalletState = { status: 'disconnected' }
let client: Promise<SignClient> | undefined
// Topics being disconnected; storedAccount skips them so a Connect during the relay call pairs again.
const dropping = new Set<string>()
let topic: string | undefined
// Bumped by disconnect, so a pairing started before it can no longer change the state.
let attempt = 0
let pending: Promise<WalletSession> | undefined
let restored = false
const stateListeners = new Set<(s: WalletState) => void>()
const pairingListeners = new Set<(uri: string) => void>()
// Signings waiting on HashPack. The SDK keeps a request pending after a local disconnect, so these settle when the session ends or the account changes.
const waiting = new Set<(err: Error) => void>()
const CHANGED_MESSAGE = 'The wallet changed the account while signing. No payment was sent.'

function setState(next: WalletState) {
  state = next
  for (const listener of stateListeners) listener(state)
}

export function subscribeWallet(listener: (s: WalletState) => void): () => void {
  stateListeners.add(listener)
  listener(state)
  restore()
  return () => {
    stateListeners.delete(listener)
  }
}

// A reload keeps the WalletConnect session in storage, so the account comes back without pairing again.
function restore(): void {
  if (restored || !env.walletConnectProjectId) return
  restored = true
  getClient().then(
    (sc) => {
      if (topic || state.status !== 'disconnected') return
      const stored = storedAccount(sc)
      if (!stored) return
      topic = stored.session.topic
      setState({ status: 'connected', accountId: stored.accountId })
    },
    () => {
      restored = false
    },
  )
}

type Session = { topic: string; namespaces: { hedera?: { accounts: string[]; methods: string[] } } }

// Only a session that can ask for hedera_signTransaction on testnet counts; anything else is no account.
function accountOf(session: Session): string | null {
  const ns = session.namespaces.hedera
  if (!ns?.methods.includes(SIGN_METHOD)) return null
  return accountIn(ns.accounts)
}

function accountIn(accounts: unknown): string | null {
  if (!Array.isArray(accounts)) return null
  const account = accounts.find((a): a is string => typeof a === 'string' && a.startsWith(`${CHAIN}:`))
  return account ? account.split(':').pop() ?? null : null
}

function storedAccount(sc: SignClient): { session: Session; accountId: string } | null {
  for (const session of sc.session.getAll()) {
    if (dropping.has(session.topic)) continue
    const accountId = accountOf(session)
    if (accountId) return { session, accountId }
  }
  return null
}

// Removes what the SDK's deleteSession removes, for when the relay refused the disconnect. Storage first: a stalled unsubscribe must not keep the user signed in.
async function deleteLocal(sc: SignClient, t: string): Promise<void> {
  const { core } = sc
  const publicKey = sessionExists(sc, t) ? sc.session.get(t).self.publicKey : undefined
  await sc.session.delete(t, DISCONNECT_REASON).catch(() => {})
  void core.relayer.unsubscribe(t).catch(() => {})
  try {
    core.expirer.del(t)
    if (core.crypto.keychain.has(t)) await core.crypto.deleteSymKey(t)
    if (publicKey && core.crypto.keychain.has(publicKey)) await core.crypto.deleteKeyPair(publicKey)
  } catch {
    // The session is already out of storage; a leftover key does not fail the sign-out.
  }
}

// A relay that refuses the disconnect must not leave the session in storage, or a reload signs the user back in.
function dropSession(sc: SignClient, t: string): Promise<void> {
  dropping.add(t)
  return sc.disconnect({ topic: t, reason: DISCONNECT_REASON })
    .catch(() => deleteLocal(sc, t))
    .catch(() => {})
    .finally(() => dropping.delete(t))
}

// The pairing URI is what the wallet scans or opens; the onboarding screen shows it.
export function subscribePairing(listener: (uri: string) => void): () => void {
  pairingListeners.add(listener)
  return () => {
    pairingListeners.delete(listener)
  }
}

// One init for the page lifetime: a second SignClient.init reuses the same core, so retrying a hung init gains nothing.
function getClient(): Promise<SignClient> {
  if (!client) {
    const init: Promise<SignClient> = SignClient.init({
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
      sc.on('session_update', (e) => followSession(sc, e.topic))
      return sc
    }, (err: unknown) => {
      if (client === init) client = undefined
      throw err
    })
    client = init
  }
  return client
}

// Drops the session when the wallet ends it, so the next payment pairs again.
function forget(deleted: string) {
  if (topic !== deleted) return
  topic = undefined
  interruptSigning()
  setState({ status: 'disconnected' })
}

// Reads the stored session: the SDK writes a session_update there before emitting it. session_event is not followed, since its chain is not checked.
function followSession(sc: SignClient, t: string): void {
  if (topic !== t || state.status !== 'connected') return
  if (!sessionExists(sc, t)) return forget(t)
  const accountId = accountOf({ topic: t, namespaces: sc.session.get(t).namespaces })
  if (!accountId) return void disconnectWallet()
  if (accountId === state.accountId) return
  interruptSigning()
  setState({ status: 'connected', accountId })
}

function interruptSigning(): void {
  const stops = [...waiting]
  waiting.clear()
  for (const stop of stops) stop(new Error(CHANGED_MESSAGE))
}

function untilInterrupted<T>(work: Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    waiting.add(reject)
    work.then(resolve, reject).finally(() => waiting.delete(reject))
  })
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

// A second tap while a pairing is open joins it instead of opening another proposal.
export function connectWallet(): Promise<WalletSession> {
  if (!env.walletConnectProjectId) return Promise.reject(new WalletError('unreachable'))
  if (state.status === 'connected') return Promise.resolve({ accountId: state.accountId })
  if (!pending) {
    const next: Promise<WalletSession> = pair().finally(() => {
      if (pending === next) pending = undefined
    })
    pending = next
  }
  return pending
}

// A session the relay already stored (a reload before restore finished) is reused, not paired again.
async function openSession(live: () => boolean): Promise<{ sc: SignClient; session: Session; fresh: boolean }> {
  const sc = await getClient()
  if (!live()) throw new WalletError('unreachable')
  const stored = storedAccount(sc)
  if (stored) return { sc, session: stored.session, fresh: false }
  const { uri, approval } = await sc.connect({
    requiredNamespaces: {
      hedera: { chains: [CHAIN], methods: [SIGN_METHOD], events: [] },
    },
  })
  if (uri && live()) {
    // The Hedera extension bridge opens HashPack when installed. The same URI remains available for manual pairing.
    window.postMessage({ type: `hedera-extension-connect-${HASHPACK_EXTENSION_ID}`, pairingString: uri }, window.location.origin)
    for (const listener of pairingListeners) listener(uri)
  }
  return { sc, session: await approval(), fresh: true }
}

async function pair(): Promise<WalletSession> {
  const mine = ++attempt
  let deadlinePassed = false
  setState({ status: 'connecting' })
  const opening = openSession(() => mine === attempt && !deadlinePassed)
  let timer: ReturnType<typeof setTimeout> | undefined
  const expired = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      deadlinePassed = true
      reject(new WalletError('unreachable'))
      // A late approval would leave a session no one tracks.
      void opening.then(({ sc, session, fresh }) => (fresh ? dropSession(sc, session.topic) : undefined), () => {})
    }, PAIR_TIMEOUT_MS)
  })
  try {
    const { sc, session } = await Promise.race([opening, expired])
    const accountId = accountOf(session)
    if (!accountId) {
      await dropSession(sc, session.topic)
      throw new WalletError('unreachable')
    }
    if (mine !== attempt) {
      await dropSession(sc, session.topic)
      throw new WalletError('cancelled')
    }
    topic = session.topic
    setState({ status: 'connected', accountId })
    return { accountId }
  } catch (err) {
    if (mine === attempt) setState({ status: 'disconnected' })
    throw toWalletError(err)
  } finally {
    clearTimeout(timer)
  }
}

export async function disconnectWallet(): Promise<void> {
  attempt += 1
  pending = undefined
  interruptSigning()
  const sc = client
  const current = topic
  topic = undefined
  setState({ status: 'disconnected' })
  if (!sc || !current) return
  dropping.add(current)
  try {
    await sc.then((c) => dropSession(c, current), () => {})
  } finally {
    dropping.delete(current)
  }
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
  let tx: Transaction
  try {
    tx = Transaction.fromBytes(signed)
  } catch {
    // The SDK refuses a transaction with no valid start, so that case lands here.
    throw new Error('The wallet changed the payment: the transaction cannot be read.')
  }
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
  const validStart = tx.transactionId?.validStart?.toDate().getTime()
  if (validStart === undefined) throw new Error('The wallet changed the payment: no valid start.')
  const windowSeconds = Math.min(accepted.maxTimeoutSeconds, tx.transactionValidDuration)
  if (validStart + windowSeconds * 1000 <= Date.now()) {
    throw new Error('The payment expired while it waited for HashPack. Pick again.')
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
  // Asked after the wallet replies and again before the signed bytes return: a sign-out or account switch during any await must not return a signature.
  stillPayer?(): boolean
}

// The wallet signs one node's TransactionBody (base64). Its signature is checked against the payer key before the transfer is returned.
export async function signWith(req: PaymentRequirements, payer: string, deps: TransferDeps): Promise<string> {
  const body = transactionBody(buildTransfer(payer, req.accepted))
  const stillPayer = () => {
    if (deps.stillPayer && !deps.stillPayer()) {
      throw new Error(CHANGED_MESSAGE)
    }
  }
  let reply: unknown
  try {
    reply = await deps.sign(toBase64(body))
  } catch (err) {
    throw toWalletError(err)
  }
  stillPayer()
  const { sigPair } = signatureMapFrom(reply)
  const key = await deps.payerKey()
  if (sigPair.length === 0 || !sigPair.every((pair) => verifies(key, body, pair))) {
    throw new Error('The wallet signature does not match the payer account. No payment was sent.')
  }
  const signed = proto.TransactionList.encode({
    transactionList: [{ signedTransactionBytes: proto.SignedTransaction.encode({ bodyBytes: body, sigMap: { sigPair } }).finish() }],
  }).finish()
  checkTransfer(signed, payer, req.accepted)
  stillPayer()
  return toBase64(signed)
}

// shortcut: fixed testnet node 0.0.3 and the SDK default valid duration (120 s); the facilitator's node list and window are unconfirmed, upgrade when they are
export async function signTransfer(req: PaymentRequirements, payer: string): Promise<string> {
  if (state.status !== 'connected' || state.accountId !== payer || !topic) throw new WalletError('unreachable')
  const current = topic
  const sc = await getClient().catch((err: unknown) => {
    throw toWalletError(err)
  })
  if (!sessionExists(sc, current)) {
    forget(current)
    throw new WalletError('unreachable')
  }
  return untilInterrupted(
    signWith(req, payer, {
      sign: (body) =>
        sc.request<unknown>({
          topic: current,
          chainId: CHAIN,
          request: { method: SIGN_METHOD, params: { signerAccountId: `${CHAIN}:${payer}`, transactionBody: body } },
        }),
      payerKey: () => fetchPayerKey(payer),
      stillPayer: () => state.status === 'connected' && state.accountId === payer && topic === current && sessionExists(sc, current),
    }),
  )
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
