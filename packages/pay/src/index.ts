import { AccountId, Client, Hbar, PrivateKey, TransactionId, TransferTransaction } from '@hashgraph/sdk';

export { decodePayment, type Decoded } from './decode.js';

export type PaymentRequirements = {
  x402Version: number;
  resource: unknown;
  scheme: string;
  network: string;
  asset: string;
  payTo: string;
  amount: string;
  maxTimeoutSeconds: number;
  extra: { feePayer: string };
};
export type Terms = { ghost: string; network: string; maxTinybar: string };
export type Signer = (req: PaymentRequirements, terms?: Terms) => Promise<string>;

const HBAR_ASSET = '0.0.0';
export const isRawHexKey = (key: string): boolean => /^(0x)?[0-9a-f]{64}$/i.test(key);
const ACCOUNT = /^0\.0\.\d+$/;

// Refuses a 402 that names another payee, asset, network, or more than the expected fee.
export function checkTerms(req: PaymentRequirements, t: Terms): void {
  if (req.asset !== HBAR_ASSET) throw new Error(`asset ${req.asset}, expected ${HBAR_ASSET}`);
  if (req.payTo !== t.ghost) throw new Error(`payTo ${req.payTo} differs from GHOST_ACCOUNT_ID ${t.ghost}`);
  if (req.network !== t.network) throw new Error(`network ${req.network}, expected ${t.network}`);
  if (BigInt(req.amount) > BigInt(t.maxTinybar)) {
    throw new Error(`amount ${req.amount} exceeds expected fee ${t.maxTinybar} tinybar`);
  }
}

// Builds and signs the payer's half of the Hedera transfer. The facilitator adds the fee payer's signature.
// DER only: the SDK reads a raw 64-hex key as Ed25519 even when it is ECDSA, so the signature would not match the account.
export function payerSigner(p: { payer: string; key: string; client?: Client }): Signer {
  if (isRawHexKey(p.key)) throw new Error('payer key is raw hex: use the DER key (toStringDer), not the raw key');
  const key = PrivateKey.fromStringDer(p.key);
  return async (req, terms) => {
    if (terms !== undefined) checkTerms(req, terms);
    const feePayer = req.extra.feePayer;
    if (!ACCOUNT.test(feePayer) || feePayer === p.payer) throw new Error(`fee payer ${feePayer} cannot be the payer`);
    if (req.payTo === p.payer) throw new Error('payTo is the payer account');
    const tiny = Number(req.amount);
    if (!Number.isSafeInteger(tiny) || tiny <= 0) throw new Error(`amount ${req.amount} is not a positive tinybar count`);
    const client = p.client ?? Client.forTestnet();
    let tx: TransferTransaction;
    try {
      tx = new TransferTransaction()
        .setTransactionId(TransactionId.generate(AccountId.fromString(feePayer)))
        .addHbarTransfer(p.payer, Hbar.fromTinybars(-tiny))
        .addHbarTransfer(req.payTo, Hbar.fromTinybars(tiny))
        .freezeWith(client);
    } finally {
      if (p.client === undefined) await client.close();
    }
    await tx.sign(key);
    const accepted = {
      scheme: req.scheme,
      network: req.network,
      asset: req.asset,
      amount: req.amount,
      payTo: req.payTo,
      maxTimeoutSeconds: req.maxTimeoutSeconds,
      extra: req.extra,
    };
    const payload = {
      x402Version: req.x402Version,
      resource: req.resource,
      accepted,
      payload: { transaction: Buffer.from(tx.toBytes()).toString('base64') },
    };
    return Buffer.from(JSON.stringify(payload)).toString('base64');
  };
}
