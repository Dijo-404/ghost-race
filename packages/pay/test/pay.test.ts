import { AccountDeleteTransaction, AccountId, Hbar, PrivateKey, TokenId, Transaction, TransactionId, TransferTransaction } from '@hashgraph/sdk';
import { describe, expect, it } from 'vitest';
import { checkTerms, decodePayment, payerSigner, type PaymentRequirements } from '../src/index.js';

const PAYER = '0.0.123456';
const GHOST = '0.0.900';
const FEE_PAYER = '0.0.7162784';
const AMOUNT = '50000000';
const RESOURCE = { url: 'http://api.test/api/demo/pick' };
const REQ: PaymentRequirements = {
  x402Version: 2,
  resource: RESOURCE,
  scheme: 'exact',
  network: 'hedera:testnet',
  asset: '0.0.0',
  payTo: GHOST,
  amount: AMOUNT,
  maxTimeoutSeconds: 60,
  extra: { feePayer: FEE_PAYER },
};
const key = PrivateKey.generateECDSA();

// Freezes with a hand-set node and signs with the payer key, so no network is needed.
async function header(tx: Transaction): Promise<string> {
  tx.setNodeAccountIds([AccountId.fromString('0.0.3')]).freeze();
  await tx.sign(key);
  const payload = {
    x402Version: 2,
    resource: RESOURCE,
    accepted: { network: 'hedera:testnet' },
    payload: { transaction: Buffer.from(tx.toBytes()).toString('base64') },
  };
  return Buffer.from(JSON.stringify(payload)).toString('base64');
}

function transfer(legs: [string, number][], feePayer = FEE_PAYER): TransferTransaction {
  const tx = new TransferTransaction().setTransactionId(TransactionId.generate(AccountId.fromString(feePayer)));
  for (const [account, tiny] of legs) tx.addHbarTransfer(account, Hbar.fromTinybars(tiny));
  return tx;
}

describe('payerSigner and decodePayment', () => {
  it('round trips a signed payment: payer, payee, amount and fee payer come from the transfer', async () => {
    const signed = await payerSigner({ payer: PAYER, key: key.toStringDer() })(REQ);
    expect(decodePayment(signed)).toEqual({
      network: 'hedera:testnet',
      feePayer: FEE_PAYER,
      validStart: expect.any(String),
      payer: PAYER,
      payee: GHOST,
      amountTinybar: AMOUNT,
    });
  });

  it('checks the terms when given, so the signer refuses a 402 with another payee', async () => {
    const terms = { ghost: GHOST, network: 'hedera:testnet', maxTinybar: AMOUNT };
    expect(() => checkTerms({ ...REQ, payTo: '0.0.777' }, terms)).toThrow('differs');
    await expect(payerSigner({ payer: PAYER, key: key.toStringDer() })({ ...REQ, payTo: '0.0.777' }, terms)).rejects.toThrow('differs');
  });

  it('reads the amount from the signed bytes, so a tampered amount is what the caller sees', async () => {
    const h = await header(transfer([[PAYER, -1], [GHOST, 1]]));
    expect(decodePayment(h).amountTinybar).toBe('1');
  });

  it('reads the payee from the signed bytes, so a wrong payee is what the caller sees', async () => {
    const h = await header(transfer([[PAYER, -5], ['0.0.777', 5]]));
    expect(decodePayment(h)).toMatchObject({ payer: PAYER, payee: '0.0.777', amountTinybar: '5' });
  });

  it('refuses a transfer with an extra third account', async () => {
    const h = await header(transfer([[PAYER, -5], [GHOST, 4], ['0.0.777', 1]]));
    expect(() => decodePayment(h)).toThrow('has 3 HBAR transfers, expected 2');
  });

  it('refuses a transfer that also moves a token', async () => {
    const tx = transfer([[PAYER, -5], [GHOST, 5]]).addTokenTransfer(TokenId.fromString('0.0.5555'), PAYER, -1);
    const h = await header(tx);
    expect(() => decodePayment(h)).toThrow('moves tokens');
  });

  it('refuses transfers that do not balance', async () => {
    const h = await header(transfer([[PAYER, -5], [GHOST, 4]]));
    expect(() => decodePayment(h)).toThrow('do not balance');
  });

  it('refuses a payment where the fee payer is the debited account', async () => {
    const h = await header(transfer([[FEE_PAYER, -5], [GHOST, 5]]));
    expect(() => decodePayment(h)).toThrow('the fee payer moves HBAR');
  });

  it('refuses a debit that spends an allowance, even though the fee payer signed the transfer', async () => {
    const tx = new TransferTransaction()
      .setTransactionId(TransactionId.generate(AccountId.fromString(FEE_PAYER)))
      .addApprovedHbarTransfer(PAYER, Hbar.fromTinybars(-5))
      .addHbarTransfer(GHOST, Hbar.fromTinybars(5));
    const h = await header(tx);
    expect(() => decodePayment(h)).toThrow('transaction spends an allowance');
  });

  it('refuses a transaction that is not a transfer', async () => {
    const tx = new AccountDeleteTransaction()
      .setTransactionId(TransactionId.generate(AccountId.fromString(FEE_PAYER)))
      .setAccountId(PAYER)
      .setTransferAccountId(GHOST);
    const h = await header(tx);
    expect(() => decodePayment(h)).toThrow('not a TransferTransaction');
  });

  it.each([
    ['a header that is not base64 JSON', 'not a header!'],
    ['a JSON null', Buffer.from('null').toString('base64')],
    ['a header without a transaction', Buffer.from(JSON.stringify({ accepted: { network: 'hedera:testnet' } })).toString('base64')],
    ['a header without an accepted network', Buffer.from(JSON.stringify({ payload: { transaction: 'AAAA' } })).toString('base64')],
    ['transaction bytes that are not a transaction', Buffer.from(JSON.stringify({ accepted: { network: 'hedera:testnet' }, payload: { transaction: 'AAAA' } })).toString('base64')],
  ])('refuses %s', (_label, bad) => {
    expect(() => decodePayment(bad)).toThrow('payment refused');
  });
});
