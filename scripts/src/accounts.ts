import { AccountCreateTransaction, Client, Hbar, PrivateKey } from '@hashgraph/sdk'
import type { PublicKey } from '@hashgraph/sdk'
import { need, opt } from './env.js'

const GHOST_HBAR = 10
const FLAGS = ['--dry-run', '--force']

export type EcdsaAccount = { accountId: string; privateKey: string; evmAddress: string }
export type AccountClient = { createAccount(key: PublicKey, initialHbar: number): Promise<string>; close(): void }
export type AccountConnect = (network: string, payerId: string, payerKey: string) => AccountClient

function connectHedera(network: string, payerId: string, payerKey: string): AccountClient {
  const client = Client.forName(network).setOperator(payerId, payerKey)
  return {
    async createAccount(key, initialHbar) {
      const response = await new AccountCreateTransaction()
        .setECDSAKeyWithAlias(key)
        .setInitialBalance(new Hbar(initialHbar))
        .execute(client)
      const receipt = await response.getReceipt(client)
      if (!receipt.accountId) throw new Error('Account create receipt has no account ID')
      return receipt.accountId.toString()
    },
    close: () => client.close(),
  }
}

// DER, not raw hex: the ghost service and the JS SDK read a 32-byte raw key as Ed25519.
export async function createEcdsaAccount(
  opts: { payerId: string; payerKey: string; network: string; initialHbar: number; privateKey?: string },
  connect: AccountConnect = connectHedera,
): Promise<EcdsaAccount> {
  const key = opts.privateKey === undefined ? PrivateKey.generateECDSA() : PrivateKey.fromStringECDSA(opts.privateKey)
  const client = connect(opts.network, opts.payerId, opts.payerKey)
  try {
    const accountId = await client.createAccount(key.publicKey, opts.initialHbar)
    return { accountId, privateKey: key.toStringDer(), evmAddress: key.publicKey.toEvmAddress() }
  } finally {
    client.close()
  }
}

export async function runAccounts(argv: string[], connect: AccountConnect = connectHedera): Promise<void> {
  const unknown = argv.filter((arg) => !FLAGS.includes(arg))
  if (unknown.length > 0) throw new Error(`Unknown flag ${unknown.join(', ')}. Allowed: ${FLAGS.join(', ')}`)
  const dryRun = argv.includes('--dry-run')
  const force = argv.includes('--force')
  const network = opt('HEDERA_NETWORK', 'testnet')
  const payer = dryRun ? null : { id: need('OPERATOR_ACCOUNT_ID'), key: need('OPERATOR_PRIVATE_KEY') }

  let ghostId = opt('GHOST_ACCOUNT_ID', '')
  if (ghostId === '' || force) {
    const keyText = opt('GHOST_PRIVATE_KEY', '')
    if (payer === null) {
      const source = keyText === '' ? 'a new key (printed once)' : 'GHOST_PRIVATE_KEY'
      console.log(`# dry run: would create ghost account with ${GHOST_HBAR} HBAR and ${source}`)
    } else {
      const ghost = await createEcdsaAccount(
        {
          payerId: payer.id,
          payerKey: payer.key,
          network,
          initialHbar: GHOST_HBAR,
          privateKey: keyText === '' ? undefined : keyText,
        },
        connect,
      )
      ghostId = ghost.accountId
      console.log(`# ghost account created, EVM address ${ghost.evmAddress}`)
      if (keyText === '') console.log(`GHOST_PRIVATE_KEY=${ghost.privateKey} # new key, paste into .env (shown once)`)
    }
  } else {
    console.log('# ghost account exists')
  }

  console.log('# operator account is the payer and must already exist and be funded (human step)')
  console.log(`GHOST_ACCOUNT_ID=${ghostId === '' ? '(planned)' : ghostId}`)
  console.log(`OPERATOR_ACCOUNT_ID=${opt('OPERATOR_ACCOUNT_ID', '')}`)
}

export default async function (argv: string[]) {
  await runAccounts(argv)
}
