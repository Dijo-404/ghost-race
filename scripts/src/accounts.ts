import { AccountCreateTransaction, Client, Hbar, PrivateKey } from '@hashgraph/sdk'
import { need, opt } from './env.js'

const GHOST_HBAR = 10

export type EcdsaAccount = { accountId: string; privateKey: string; evmAddress: string }

export async function createEcdsaAccount(opts: {
  payerId: string
  payerKey: string
  network: string
  initialHbar: number
  privateKey?: string
}): Promise<EcdsaAccount> {
  const key = opts.privateKey === undefined ? PrivateKey.generateECDSA() : PrivateKey.fromStringECDSA(opts.privateKey)
  const client = Client.forName(opts.network).setOperator(opts.payerId, opts.payerKey)
  const response = await new AccountCreateTransaction()
    .setECDSAKeyWithAlias(key.publicKey)
    .setInitialBalance(new Hbar(opts.initialHbar))
    .execute(client)
  const receipt = await response.getReceipt(client)
  if (!receipt.accountId) throw new Error('Account create receipt has no account ID')
  return {
    accountId: receipt.accountId.toString(),
    privateKey: key.toStringRaw(),
    evmAddress: key.publicKey.toEvmAddress(),
  }
}

export default async function (argv: string[]) {
  const force = argv.includes('--force')
  const network = opt('HEDERA_NETWORK', 'testnet')
  const payerId = need('OPERATOR_ACCOUNT_ID')
  const payerKey = need('OPERATOR_PRIVATE_KEY')

  let ghostId = opt('GHOST_ACCOUNT_ID', '')
  if (ghostId === '' || force) {
    const keyText = opt('GHOST_PRIVATE_KEY', '')
    const ghost = await createEcdsaAccount({
      payerId,
      payerKey,
      network,
      initialHbar: GHOST_HBAR,
      privateKey: keyText === '' ? undefined : keyText,
    })
    ghostId = ghost.accountId
    console.log(`# ghost account created, EVM address ${ghost.evmAddress}`)
    if (keyText === '') console.log(`GHOST_PRIVATE_KEY=${ghost.privateKey} # new key, paste into .env (shown once)`)
  } else {
    console.log('# ghost account exists')
  }

  console.log('# operator account is the payer and must already exist and be funded (human step)')
  console.log(`GHOST_ACCOUNT_ID=${ghostId}`)
  console.log(`OPERATOR_ACCOUNT_ID=${payerId}`)
}
