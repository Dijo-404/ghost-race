import { Client, KeyList, PrivateKey, TopicCreateTransaction } from '@hashgraph/sdk'
import type { Key, PublicKey } from '@hashgraph/sdk'
import { need, opt } from './env.js'

export type Env = Record<string, string | undefined>
export type TopicClient = { createTopic(memo: string, submitKey: Key): Promise<string> }
export type TopicConnect = (network: string, payerId: string, payerKey: string) => TopicClient & { close(): void }
export type Keys = { ghost: () => PublicKey; operator: () => PublicKey }
export type Row = {
  name: string
  envVar: string
  memo: string
  holder: string
  id: string | null
  status: 'created' | 'exists' | 'planned'
}

const FLAGS = ['--dry-run', '--force']

const SPECS = [
  { name: 'commits', envVar: 'TOPIC_COMMITS', holder: 'Ghost (ghost key)', key: (k: Keys) => k.ghost() },
  { name: 'rounds', envVar: 'TOPIC_ROUNDS', holder: 'Operator (operator key)', key: (k: Keys) => k.operator() },
  {
    name: 'ledger',
    envVar: 'TOPIC_LEDGER',
    holder: 'Ghost or operator (1 of 2)',
    key: (k: Keys) => new KeyList([k.ghost(), k.operator()], 1),
  },
]

export async function ensureTopics(
  client: TopicClient | null,
  env: Env,
  keys: Keys,
  force: boolean,
  report: (row: Row) => void = () => {},
): Promise<Row[]> {
  const rows: Row[] = []
  for (const spec of SPECS) {
    const memo = `ghost-race:${spec.name}`
    const base = { name: spec.name, envVar: spec.envVar, memo, holder: spec.holder }
    const existing = env[spec.envVar]
    let row: Row
    if (existing && !force) row = { ...base, id: existing, status: 'exists' }
    else if (client === null) row = { ...base, id: null, status: 'planned' }
    else row = { ...base, id: await client.createTopic(memo, spec.key(keys)), status: 'created' }
    rows.push(row)
    report(row)
  }
  return rows
}

function connectTopics(network: string, payerId: string, payerKey: string): TopicClient & { close(): void } {
  const client = Client.forName(network).setOperator(payerId, payerKey)
  return {
    async createTopic(memo, submitKey) {
      const response = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(submitKey).execute(client)
      const receipt = await response.getReceipt(client)
      if (!receipt.topicId) throw new Error('Topic create receipt has no topic ID')
      return receipt.topicId.toString()
    },
    close: () => client.close(),
  }
}

export async function runTopics(argv: string[], connect: TopicConnect = connectTopics): Promise<Row[]> {
  const unknown = argv.filter((arg) => !FLAGS.includes(arg))
  if (unknown.length > 0) throw new Error(`Unknown flag ${unknown.join(', ')}. Allowed: ${FLAGS.join(', ')}`)
  const dryRun = argv.includes('--dry-run')
  const force = argv.includes('--force')
  const network = opt('HEDERA_NETWORK', 'testnet')
  const payer = dryRun ? null : { id: need('OPERATOR_ACCOUNT_ID'), key: need('OPERATOR_PRIVATE_KEY') }
  const keys: Keys = {
    ghost: () => PrivateKey.fromStringECDSA(need('GHOST_PRIVATE_KEY')).publicKey,
    operator: () => PrivateKey.fromString(need('OPERATOR_PRIVATE_KEY')).publicKey,
  }
  const needsClient = SPECS.some((spec) => force || !process.env[spec.envVar])
  const client = payer !== null && needsClient ? connect(network, payer.id, payer.key) : null
  let rows: Row[]
  try {
    rows = await ensureTopics(client, process.env, keys, force, (row) => {
      if (row.id !== null) console.log(`${row.envVar}=${row.id}`)
    })
  } finally {
    client?.close()
  }
  console.log('\n| Topic | ID | Submit key holder | HashScan |\n| --- | --- | --- | --- |')
  for (const row of rows) {
    const id = row.id ?? '(planned)'
    const link = row.id === null ? '' : `https://hashscan.io/${network}/topic/${row.id}`
    console.log(`| ${row.name} | ${id} | ${row.holder} | ${link} |`)
  }
  return rows
}

export default async function (argv: string[]) {
  await runTopics(argv)
}
