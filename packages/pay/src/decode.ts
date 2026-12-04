import { Transaction, TransferTransaction } from '@hashgraph/sdk';

export type Decoded = {
  network: string;
  feePayer: string;
  validStart: string;
  payer: string;
  payee: string;
  amountTinybar: string;
};

const refuse = (why: string) => new Error(`payment refused: ${why}`);

// Reads the payer from the signed transfer, not from the facilitator's reply, which names the fee payer.
// Refuses anything but one HBAR debit and one HBAR credit of the same amount that leave the fee payer untouched.
export function decodePayment(header: string): Decoded {
  let body: { accepted?: { network?: unknown }; payload?: { transaction?: unknown } } | null;
  try {
    body = JSON.parse(Buffer.from(header, 'base64').toString('utf8'));
  } catch {
    throw refuse('header is not base64 JSON');
  }
  const network = body?.accepted?.network;
  const bytes = body?.payload?.transaction;
  if (typeof network !== 'string' || typeof bytes !== 'string') throw refuse('no accepted network or transaction');

  let tx: Transaction;
  try {
    tx = Transaction.fromBytes(Buffer.from(bytes, 'base64'));
  } catch {
    throw refuse('transaction bytes are not a Hedera transaction');
  }
  if (!(tx instanceof TransferTransaction)) throw refuse('transaction is not a TransferTransaction');
  if (tx.tokenTransfers.size > 0 || tx.nftTransfers.size > 0) throw refuse('transaction moves tokens');
  const id = tx.transactionId;
  if (id === null || id.validStart === null || id.accountId === null) throw refuse('transaction has no transaction ID');

  const feePayer = id.accountId.toString();
  const legs = tx.hbarTransfersList.map((t) => ({ account: t.accountId.toString(), tiny: BigInt(t.amount.toTinybars().toString()), approved: t.isApproved }));
  if (legs.length !== 2) throw refuse(`transaction has ${legs.length} HBAR transfers, expected 2`);
  // An approved leg spends an allowance granted to the fee payer, so the debited account never signed it.
  if (legs.some((l) => l.approved)) throw refuse('transaction spends an allowance');
  const debit = legs.find((l) => l.tiny < 0n);
  const credit = legs.find((l) => l.tiny > 0n);
  if (debit === undefined || credit === undefined) throw refuse('transaction needs one debit and one credit');
  if (debit.tiny + credit.tiny !== 0n) throw refuse('transfers do not balance');
  if (debit.account === feePayer || credit.account === feePayer) throw refuse('the fee payer moves HBAR');

  return {
    network,
    feePayer,
    validStart: id.validStart.toString(),
    payer: debit.account,
    payee: credit.account,
    amountTinybar: credit.tiny.toString(),
  };
}
