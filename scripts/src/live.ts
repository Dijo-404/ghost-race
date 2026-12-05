import { writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { fetchTopicMessages } from '@ghost/protocol/mirror'
import type { MirrorMessage } from '@ghost/protocol/mirror'
import './env.js'
import { hashscanAccount, hashscanTopic, isTxHash, sepoliaTx } from './lib/explorer-links.js'

const OUT = resolve(dirname(fileURLToPath(import.meta.url)), '../../docs/live.md')
const SEPOLIA_CHAIN = '11155111'
const ROUND_ID = /^(r-\d{4}-\d{2}-\d{2}T\d{2}:\d{2}Z|f-[0-9a-f]{8})$/
const PHASE = /^(open|close)$/
const QUOTE_ID = /^[A-Za-z0-9._:/+=-]{1,128}$/
const AMOUNT = /^\d+$/
const TOPICS = [
  { name: 'commits', envVar: 'TOPIC_COMMITS' },
  { name: 'rounds', envVar: 'TOPIC_ROUNDS' },
  { name: 'ledger', envVar: 'TOPIC_LEDGER' },
] as const

export type LiveDeps = {
  env: Record<string, string | undefined>
  fetch: typeof fetch
  write: (markdown: string) => void
}

type Body = { type?: unknown; id?: unknown; quoteId?: unknown; phase?: unknown; amountOut?: unknown; swapTx?: unknown }

const field = (value: unknown, shape: RegExp): string => (typeof value === 'string' && shape.test(value) ? value : 'invalid')
const bodyOf = (m: MirrorMessage): Body => (m.body ?? {}) as Body
const ofType = (list: MirrorMessage[], type: string): MirrorMessage[] => list.filter((m) => bodyOf(m).type === type)

function nanos(timestamp: string): bigint {
  const m = /^(\d+)\.(\d{9})$/.exec(timestamp)
  if (!m) throw new Error(`bad consensus timestamp from Mirror Node: ${timestamp}`)
  return BigInt(m[1] as string) * 1_000_000_000n + BigInt(m[2] as string)
}

function latest(all: MirrorMessage[]): string {
  let best: MirrorMessage | undefined
  for (const m of all) if (best === undefined || nanos(m.consensusTimestamp) > nanos(best.consensusTimestamp)) best = m
  return best?.consensusTimestamp ?? 'none'
}

export async function runLive(over: Partial<LiveDeps> = {}): Promise<string> {
  const deps: LiveDeps = {
    env: process.env,
    fetch: (url) => fetch(url, { redirect: 'error' }),
    write: (markdown) => writeFileSync(OUT, markdown),
    ...over,
  }
  const env = deps.env
  const missing: string[] = []
  const val = (name: string): string | null => {
    const v = env[name]
    if (v) return v
    missing.push(name)
    return null
  }
  const shown = (name: string, v: string | null): string => v ?? `MISSING: ${name}`

  const network = env.HEDERA_NETWORK || 'testnet'
  const mirror = env.MIRROR_NODE_URL || 'https://testnet.mirrornode.hedera.com'
  const ids: Record<string, string | null> = Object.fromEntries(TOPICS.map((t) => [t.name, val(t.envVar)]))
  const messages = new Map<string, MirrorMessage[]>()
  for (const t of TOPICS) {
    const id = ids[t.name]
    if (id) messages.set(t.name, await fetchTopicMessages(mirror, id, { fetch: deps.fetch }))
  }
  const ghost = val('GHOST_ACCOUNT_ID')
  const operator = val('OPERATOR_ACCOUNT_ID')
  const ens = val('ENS_NAME')
  const chain = val('SWAP_CHAIN_ID')
  const negative = val('NEGATIVE_TX_HASH')

  const all = [...messages.values()].flat()
  const lines: string[] = ['# Live IDs', '', 'Written by `npm run run -w @ghost/scripts -- live` from Mirror Node and the repo-root `.env`. Do not edit by hand.', '']
  lines.push(`Data as of consensus timestamp ${latest(all)}.`, '', '## Hedera topics', '', '| Topic | ID | Messages | HashScan |', '| --- | --- | --- | --- |')
  for (const t of TOPICS) {
    const id = ids[t.name] ?? null
    const count = messages.get(t.name)?.length
    const link = id ? hashscanTopic(network, id) : '-'
    lines.push(`| ${t.name} | ${shown(t.envVar, id)} | ${count ?? '-'} | ${link} |`)
  }
  lines.push('', '## Ghost account', '', ghost ? hashscanAccount(network, ghost) : shown('GHOST_ACCOUNT_ID', ghost))
  lines.push('', '## Operator account', '', operator ? hashscanAccount(network, operator) : shown('OPERATOR_ACCOUNT_ID', operator))
  lines.push('', '## ENS name', '', shown('ENS_NAME', ens))

  const rounds = messages.get('rounds')
  lines.push('', '## Latest quotes', '', '| Round | Phase | Quote ID | Amount out |', '| --- | --- | --- | --- |')
  if (rounds) {
    const quotes = ofType(rounds, 'quote').slice(-3)
    for (const m of quotes) {
      const b = bodyOf(m)
      lines.push(`| ${field(b.id, ROUND_ID)} | ${field(b.phase, PHASE)} | ${field(b.quoteId, QUOTE_ID)} | ${field(b.amountOut, AMOUNT)} |`)
    }
    if (quotes.length === 0) lines.push('| none yet | - | - | - |')
  } else lines.push(`| ${shown('TOPIC_ROUNDS', null)} | - | - | - |`)

  const commits = messages.get('commits')
  lines.push('', '## Latest swap transactions', '', '| Round | Swap tx | Explorer |', '| --- | --- | --- |')
  if (commits) {
    const swaps = ofType(commits, 'reveal').filter((m) => bodyOf(m).swapTx !== null && bodyOf(m).swapTx !== undefined).slice(-3)
    for (const m of swaps) {
      const b = bodyOf(m)
      const tx = typeof b.swapTx === 'string' && isTxHash(b.swapTx) ? b.swapTx : null
      const link = chain === SEPOLIA_CHAIN && tx !== null ? sepoliaTx(tx) : 'no link'
      lines.push(`| ${field(b.id, ROUND_ID)} | ${tx ?? 'invalid'} | ${link} |`)
    }
    if (swaps.length === 0) lines.push('| none yet | - | - |')
  } else lines.push(`| ${shown('TOPIC_COMMITS', null)} | - | - |`)

  lines.push('', '## Failed setAddr', '', negative ? sepoliaTx(negative) : shown('NEGATIVE_TX_HASH', negative), '')
  const markdown = lines.join('\n')
  deps.write(markdown)
  if (missing.length > 0) throw new Error(missing.map((name) => `MISSING: ${name}`).join('\n'))
  return markdown
}

export default async function () {
  await runLive()
}
