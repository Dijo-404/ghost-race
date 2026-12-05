import { AccountId, NftId, PrivateKey, TokenId, Transaction, TransactionId, TransferTransaction } from '@hashgraph/sdk'
import { proto } from '@hiero-ledger/proto'
import { describe, expect, it, vi } from 'vitest'
import type { PaymentRequirements } from './pay'
import { buildTransfer, checkTransfer, fetchPayerKey, signWith, WalletError, type TransferDeps } from './wallet'

// Fake wallet: signs with a generated key, no WalletConnect, no network.

const PAYER = '0.0.1001'
const PAY_TO = '0.0.2002'
const FEE = '0.0.7162784'
const AMOUNT = '250000000'

const REQ: PaymentRequirements = {
  x402Version: 2,
  resource: { url: 'https://api.test/rounds/r1/picks' },
  accepted: {
    scheme: 'exact',
    network: 'hedera:testnet',
    asset: '0.0.0',
    amount: AMOUNT,
    payTo: PAY_TO,
    maxTimeoutSeconds: 60,
    extra: { feePayer: FEE },
  },
}

const isEd = (key: PrivateKey) => key.publicKey.toBytesRaw().length === 32

const b64 = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64')
const unb64 = (text: string) => new Uint8Array(Buffer.from(text, 'base64'))

// The one-node TransactionBody the wallet receives, as the SDK freezes it.
function bodyOf(tx: Transaction): Uint8Array {
  const list = proto.TransactionList.decode(tx.toBytes())
  const signed = list.transactionList[0]?.signedTransactionBytes ?? new Uint8Array()
  return proto.SignedTransaction.decode(signed).bodyBytes ?? new Uint8Array()
}

// The TransactionList the facilitator receives: the body plus the payer's signature pairs.
function seal(body: Uint8Array, key: PrivateKey): Uint8Array {
  const sig = key.sign(body)
  const sigPair = [{ pubKeyPrefix: key.publicKey.toBytesRaw(), ...(isEd(key) ? { ed25519: sig } : { ECDSASecp256k1: sig }) }]
  return proto.TransactionList.encode({
    transactionList: [{ signedTransactionBytes: proto.SignedTransaction.encode({ bodyBytes: body, sigMap: { sigPair } }).finish() }],
  }).finish()
}

// Wallet reply: a real signature over the body it was given (or over a body it altered).
function wallet(key: PrivateKey, alter?: (body: Uint8Array) => Uint8Array): TransferDeps['sign'] {
  return async (transactionBody) => {
    const body = alter ? alter(unb64(transactionBody)) : unb64(transactionBody)
    const sig = key.sign(body)
    const sigPair = [{ pubKeyPrefix: key.publicKey.toBytesRaw(), ...(isEd(key) ? { ed25519: sig } : { ECDSASecp256k1: sig }) }]
    return { signatureMap: b64(proto.SignatureMap.encode({ sigPair }).finish()) }
  }
}

const deps = (key: PrivateKey, sign = wallet(key)): TransferDeps => ({ sign, payerKey: async () => key.publicKey })

describe('signWith', () => {
  it('returns a payload that decodes to the exact transfer and passes checkTransfer', async () => {
    const key = PrivateKey.generateED25519()
    const payload = await signWith(REQ, PAYER, deps(key))

    const tx = Transaction.fromBytes(unb64(payload))
    expect(tx).toBeInstanceOf(TransferTransaction)
    expect(tx.transactionId?.accountId?.toString()).toBe(FEE)
    const legs = (tx as TransferTransaction).hbarTransfersList.map((t) => [t.accountId.toString(), t.amount.toTinybars().toString()])
    expect(legs).toEqual(expect.arrayContaining([[PAYER, `-${AMOUNT}`], [PAY_TO, AMOUNT]]))
    expect(legs).toHaveLength(2)
    expect(() => checkTransfer(unb64(payload), PAYER, REQ.accepted)).not.toThrow()
  })

  it('accepts an ECDSA payer key too', async () => {
    const key = PrivateKey.generateECDSA()
    const payload = await signWith(REQ, PAYER, deps(key))
    expect(Transaction.fromBytes(unb64(payload))).toBeInstanceOf(TransferTransaction)
  })

  it('refuses a wallet that signs a different amount', async () => {
    const key = PrivateKey.generateED25519()
    const altered = wallet(key, () => bodyOf(buildTransfer(PAYER, { ...REQ.accepted, amount: '1' })))
    await expect(signWith(REQ, PAYER, deps(key, altered))).rejects.toThrow('does not match the payer account')
  })

  it('refuses a signature from another key', async () => {
    const payerKey = PrivateKey.generateED25519()
    const other = PrivateKey.generateED25519()
    await expect(signWith(REQ, PAYER, deps(payerKey, wallet(other)))).rejects.toThrow('does not match the payer account')
  })

  it('refuses garbage replies', async () => {
    const key = PrivateKey.generateED25519()
    const replies: unknown[] = [
      {},
      null,
      { signatureMap: 'not base64 !!' },
      { signatureMap: b64(new Uint8Array([0xff, 0xff, 0x01, 0x02])) },
      { signatureMap: b64(proto.SignatureMap.encode({ sigPair: [] }).finish()) },
    ]
    for (const reply of replies) {
      await expect(signWith(REQ, PAYER, deps(key, async () => reply))).rejects.toThrow()
    }
  })

  it('maps a wallet rejection to a cancelled WalletError and sends nothing', async () => {
    const key = PrivateKey.generateED25519()
    const reject = vi.fn(async () => {
      throw new Error('User rejected the request.')
    })
    const err = await signWith(REQ, PAYER, deps(key, reject)).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(WalletError)
    expect((err as WalletError).code).toBe('cancelled')
    expect(reject).toHaveBeenCalledTimes(1)
  })

  it('sends the body to the wallet as base64 of one node body with the fee payer account', async () => {
    const key = PrivateKey.generateED25519()
    const sign = vi.fn(wallet(key))
    await signWith(REQ, PAYER, deps(key, sign))
    const sent = unb64(sign.mock.calls[0]?.[0] ?? '')
    const txId = proto.TransactionBody.decode(sent).transactionID?.accountID
    expect(`${txId?.shardNum}.${txId?.realmNum}.${txId?.accountNum}`).toBe(FEE)
  })

  it('refuses the signature when the account changes while the payer key is loading', async () => {
    const key = PrivateKey.generateED25519()
    let switched = false
    const payerKey = vi.fn(async () => {
      switched = true
      return key.publicKey
    })
    const err = await signWith(REQ, PAYER, { ...deps(key), payerKey, stillPayer: () => !switched }).catch((e: unknown) => e)
    expect((err as Error).message).toMatch(/changed the account/)
    expect(payerKey).toHaveBeenCalledTimes(1)
  })
})

describe('checkTransfer on signed bytes', () => {
  const key = PrivateKey.generateED25519()

  function transferWith(build: (tx: TransferTransaction) => void, feePayer = FEE): Uint8Array {
    const tx = new TransferTransaction()
      .setTransactionId(TransactionId.generate(AccountId.fromString(feePayer)))
      .setNodeAccountIds([AccountId.fromString('0.0.3')])
    build(tx)
    return seal(bodyOf(tx.freeze()), key)
  }

  it('refuses two legs to the same account', () => {
    const bytes = transferWith((tx) =>
      tx
        .addHbarTransfer(AccountId.fromString(PAYER), -Number(AMOUNT))
        .addHbarTransfer(AccountId.fromString(PAY_TO), Number(AMOUNT) / 2)
        .addHbarTransfer(AccountId.fromString(PAY_TO), Number(AMOUNT) / 2),
    )
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('amount or payee differs')
  })

  it('refuses an NFT leg', () => {
    const bytes = transferWith((tx) =>
      tx
        .addHbarTransfer(AccountId.fromString(PAYER), -Number(AMOUNT))
        .addHbarTransfer(AccountId.fromString(PAY_TO), Number(AMOUNT))
        .addNftTransfer(new NftId(TokenId.fromString('0.0.5555'), 1), AccountId.fromString(PAYER), AccountId.fromString(PAY_TO)),
    )
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('token or NFT transfers added')
  })

  it('refuses a transaction ID account that is not the fee payer', () => {
    const bytes = transferWith(
      (tx) =>
        tx
          .addHbarTransfer(AccountId.fromString(PAYER), -Number(AMOUNT))
          .addHbarTransfer(AccountId.fromString(PAY_TO), Number(AMOUNT)),
      '0.0.9',
    )
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('wrong transaction account')
  })

  it('refuses a payer that is also the fee payer', () => {
    const bytes = transferWith(
      (tx) =>
        tx
          .addHbarTransfer(AccountId.fromString(FEE), -Number(AMOUNT))
          .addHbarTransfer(AccountId.fromString(PAY_TO), Number(AMOUNT)),
    )
    expect(() => checkTransfer(bytes, FEE, REQ.accepted)).toThrow('fee payer moves HBAR')
  })

  it('refuses signed bytes that pay a different payee', () => {
    const bytes = transferWith((tx) =>
      tx
        .addHbarTransfer(AccountId.fromString(PAYER), -Number(AMOUNT))
        .addHbarTransfer(AccountId.fromString('0.0.9999'), Number(AMOUNT)),
    )
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('amount or payee differs')
  })

  it('refuses signed bytes that move a different amount', () => {
    const bytes = transferWith((tx) =>
      tx.addHbarTransfer(AccountId.fromString(PAYER), -1).addHbarTransfer(AccountId.fromString(PAY_TO), 1),
    )
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('amount or payee differs')
  })

  it('refuses a transfer whose own valid duration ended inside the requirement window', () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() - 20_000)
    const bytes = transferWith((tx) =>
      tx
        .setTransactionValidDuration(10)
        .addHbarTransfer(AccountId.fromString(PAYER), -Number(AMOUNT))
        .addHbarTransfer(AccountId.fromString(PAY_TO), Number(AMOUNT)),
    )
    vi.useRealTimers()
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('expired')
  })

  it('reports a transfer with no valid start as changed, not expired', () => {
    const body = proto.TransactionBody.decode(bodyOf(buildTransfer(PAYER, REQ.accepted)))
    body.transactionID = { ...body.transactionID, transactionValidStart: null }
    const bytes = seal(proto.TransactionBody.encode(body).finish(), key)
    expect(() => checkTransfer(bytes, PAYER, REQ.accepted)).toThrow('wallet changed the payment')
  })
})

describe('fetchPayerKey', () => {
  const ed = PrivateKey.generateED25519().publicKey
  const ecdsa = PrivateKey.generateECDSA().publicKey

  const fetcher = (status: number, body: unknown) =>
    vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch

  it('reads ED25519 and ECDSA keys from the Mirror Node account', async () => {
    const edKey = await fetchPayerKey(PAYER, fetcher(200, { key: { _type: 'ED25519', key: ed.toStringRaw() } }))
    expect(edKey.toStringRaw()).toBe(ed.toStringRaw())
    const ecKey = await fetchPayerKey(PAYER, fetcher(200, { key: { _type: 'ECDSA_SECP256K1', key: ecdsa.toStringRaw() } }))
    expect(ecKey.toStringRaw()).toBe(ecdsa.toStringRaw())
  })

  it('refuses an unknown key type, a missing key, a bad account and an HTTP error', async () => {
    await expect(fetchPayerKey(PAYER, fetcher(200, { key: { _type: 'ProtobufEncoded', key: 'ab' } }))).rejects.toThrow('not supported')
    await expect(fetchPayerKey(PAYER, fetcher(200, { key: null }))).rejects.toThrow('no payer key')
    await expect(fetchPayerKey('0.0.1/../x', fetcher(200, {}))).rejects.toThrow('not valid')
    await expect(fetchPayerKey(PAYER, fetcher(500, {}))).rejects.toThrow('HTTP 500')
  })
})
