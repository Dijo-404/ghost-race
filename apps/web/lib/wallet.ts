// HashPack through Hedera WalletConnect, used to pay x402 entry fees and fortunes.

import SignClient from '@walletconnect/sign-client'
import { AccountId, Hbar, TransactionId, TransferTransaction } from '@hashgraph/sdk'
import type { PaymentRequirements } from './pay'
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
const TRANSFER_METHOD = 'hedera_signAndExecuteTransaction'
const TX_ID = /^0\.0\.\d+@\d+\.\d{1,9}$/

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
        hedera: { chains: [CHAIN], methods: [TRANSFER_METHOD], events: [] },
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

// Sends the requirement's amount from the connected account to payTo and returns the transaction ID.
export async function transferHbar(req: PaymentRequirements): Promise<string> {
  if (state.status !== 'connected' || !topic) throw new WalletError('unreachable')
  const payer = AccountId.fromString(state.accountId)
  const amount = Hbar.fromTinybars(req.maxAmountRequired)
  const tx = new TransferTransaction()
    .setTransactionId(TransactionId.generate(payer))
    .setNodeAccountIds([AccountId.fromString('0.0.3')])
    .addHbarTransfer(payer, amount.negated())
    .addHbarTransfer(AccountId.fromString(req.payTo), amount)
    .freeze()
  const transactionList = btoa(String.fromCharCode(...tx.toBytes()))
  const current = topic
  let res: { transactionId?: unknown }
  let sc: SignClient | undefined
  try {
    sc = await getClient()
    if (!sessionExists(sc, current)) throw new WalletError('unreachable')
    res = (await sc.request({
      topic: current,
      chainId: CHAIN,
      request: {
        method: TRANSFER_METHOD,
        params: { signerAccountId: `${CHAIN}:${state.accountId}`, transactionList },
      },
    })) as { transactionId?: unknown }
  } catch (err) {
    if (sc && !sessionExists(sc, current)) forget(current)
    throw toWalletError(err)
  }
  if (typeof res.transactionId !== 'string' || !TX_ID.test(res.transactionId)) {
    throw new Error('The wallet returned no transaction ID.')
  }
  return res.transactionId
}
