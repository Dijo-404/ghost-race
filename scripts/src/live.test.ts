import { describe, expect, it } from 'vitest'
import { runLive } from './live.js'
import { hashscanAccount, hashscanTopic, isTxHash, sepoliaTx } from './lib/explorer-links.js'

const MIRROR = 'https://mirror.test'
const COMMITS = '0.0.1001'
const ROUNDS = '0.0.1002'
const LEDGER = '0.0.1003'
const SWAP = `0x${'a'.repeat(64)}`
const NEGATIVE = `0x${'b'.repeat(64)}`

const encode = (body: unknown): string => Buffer.from(JSON.stringify(body)).toString('base64')
const message = (seq: number, sec: number, body: unknown) => ({
  sequence_number: seq,
  consensus_timestamp: `${sec}.000000000`,
  message: encode(body),
})

const TOPICS: Record<string, { sequence_number: number; consensus_timestamp: string; message: string }[]> = {
  [COMMITS]: [
    message(1, 1764929000, { v: 1, type: 'commit', game: 'race', id: 'r-1', ghost: 'moth.x.eth' }),
    message(2, 1764929100, { v: 1, type: 'reveal', id: 'r-1', plan: {}, salt: 's', swapTx: SWAP, swapError: null }),
  ],
  [ROUNDS]: [
    message(1, 1764929010, { v: 1, type: 'quote', id: 'r-1', phase: 'open', quoteId: 'q1', amountOut: '1' }),
    message(2, 1764929020, { v: 1, type: 'quote', id: 'r-1', phase: 'open', quoteId: 'q2', amountOut: '2' }),
    message(3, 1764929030, { v: 1, type: 'quote', id: 'r-2', phase: 'close', quoteId: 'q3|x', amountOut: '3' }),
    message(4, 1764929040, { v: 1, type: 'quote', id: 'r-2', phase: 'close', quoteId: 'q4', amountOut: '4' }),
    message(5, 1764929050, { v: 1, type: 'result', id: 'r-2', status: 'ok' }),
  ],
  [LEDGER]: [message(1, 1764929200, { v: 1, type: 'ledger', kind: 'revenue', source: 'entry', amount: '5', unit: 'tinybar' })],
}

const env = (over: Record<string, string | undefined> = {}): Record<string, string | undefined> => ({
  HEDERA_NETWORK: 'testnet',
  MIRROR_NODE_URL: MIRROR,
  TOPIC_COMMITS: COMMITS,
  TOPIC_ROUNDS: ROUNDS,
  TOPIC_LEDGER: LEDGER,
  GHOST_ACCOUNT_ID: '0.0.5001',
  ENS_NAME: 'moth.ghost-race.eth',
  SWAP_CHAIN_ID: '11155111',
  NEGATIVE_TX_HASH: NEGATIVE,
  ...over,
})

const mirrorFetch = (async (url: string | URL | Request) => {
  const match = /\/api\/v1\/topics\/([\d.]+)\/messages/.exec(String(url))
  const messages = match ? TOPICS[match[1] as string] : undefined
  if (!messages) return new Response('{}', { status: 404 })
  return new Response(JSON.stringify({ messages, links: { next: null } }), { status: 200 })
}) as typeof fetch

const EXPECTED = [
  '# Live IDs',
  '',
  'Written by `npm run run -w @ghost/scripts -- live` from Mirror Node and the repo-root `.env`. Do not edit by hand.',
  '',
  'Data as of consensus timestamp 1764929200.000000000.',
  '',
  '## Hedera topics',
  '',
  '| Topic | ID | Messages | HashScan |',
  '| --- | --- | --- | --- |',
  '| commits | 0.0.1001 | 2 | https://hashscan.io/testnet/topic/0.0.1001 |',
  '| rounds | 0.0.1002 | 5 | https://hashscan.io/testnet/topic/0.0.1002 |',
  '| ledger | 0.0.1003 | 1 | https://hashscan.io/testnet/topic/0.0.1003 |',
  '',
  '## Ghost account',
  '',
  'https://hashscan.io/testnet/account/0.0.5001',
  '',
  '## ENS name',
  '',
  'moth.ghost-race.eth',
  '',
  '## Latest quotes',
  '',
  '| Round | Phase | Quote ID | Amount out |',
  '| --- | --- | --- | --- |',
  '| r-1 | open | q2 | 2 |',
  '| r-2 | close | q3\\|x | 3 |',
  '| r-2 | close | q4 | 4 |',
  '',
  '## Latest swap transactions',
  '',
  '| Round | Swap tx | Explorer |',
  '| --- | --- | --- |',
  `| r-1 | ${SWAP} | https://sepolia.etherscan.io/tx/${SWAP} |`,
  '',
  '## Failed setAddr',
  '',
  `https://sepolia.etherscan.io/tx/${NEGATIVE}`,
  '',
].join('\n')

describe('explorer URL builders', () => {
  it('builds HashScan topic and account links for a network', () => {
    expect(hashscanTopic('testnet', '0.0.1001')).toBe('https://hashscan.io/testnet/topic/0.0.1001')
    expect(hashscanAccount('mainnet', '0.0.5')).toBe('https://hashscan.io/mainnet/account/0.0.5')
  })

  it('builds Sepolia transaction links only for a 0x hash', () => {
    expect(sepoliaTx(SWAP)).toBe(`https://sepolia.etherscan.io/tx/${SWAP}`)
    expect(isTxHash(SWAP)).toBe(true)
    expect(isTxHash('0xabc')).toBe(false)
    expect(() => sepoliaTx('0xabc')).toThrow(TypeError)
  })

  it('rejects an unknown network or a malformed Hedera ID before building a URL', () => {
    expect(() => hashscanTopic('evil.example', '0.0.1')).toThrow(TypeError)
    expect(() => hashscanTopic('testnet', '0.0.1/../x')).toThrow(TypeError)
    expect(() => hashscanAccount('testnet', 'moth')).toThrow(TypeError)
  })
})

describe('runLive', () => {
  it('renders the fixture snapshot exactly and writes it once', async () => {
    const written: string[] = []
    const markdown = await runLive({ env: env(), fetch: mirrorFetch, write: (m) => written.push(m) })
    expect(markdown).toBe(EXPECTED)
    expect(written).toEqual([EXPECTED])
  })

  it('renders MISSING for an absent negative hash, writes the file, and fails', async () => {
    const written: string[] = []
    const run = runLive({ env: env({ NEGATIVE_TX_HASH: undefined }), fetch: mirrorFetch, write: (m) => written.push(m) })
    await expect(run).rejects.toThrow('MISSING: NEGATIVE_TX_HASH')
    expect(written[0]).toContain('## Failed setAddr\n\nMISSING: NEGATIVE_TX_HASH\n')
  })

  it('fails on a malformed negative hash instead of linking it', async () => {
    await expect(runLive({ env: env({ NEGATIVE_TX_HASH: 'not-a-hash' }), fetch: mirrorFetch, write: () => {} })).rejects.toThrow(
      TypeError,
    )
  })

  it('shows no explorer link for swaps on a chain without a confirmed explorer', async () => {
    const markdown = await runLive({ env: env({ SWAP_CHAIN_ID: '1301' }), fetch: mirrorFetch, write: () => {} })
    expect(markdown).toContain(`| r-1 | ${SWAP} | no link |`)
    expect(markdown).not.toContain('sepolia.etherscan.io/tx/0xaaaa')
  })

  it('does not link a swap value that is not a transaction hash', async () => {
    const bad = (async (url: string | URL | Request) => {
      if (!String(url).includes('/0.0.1001/')) return mirrorFetch(url)
      const body = { v: 1, type: 'reveal', id: 'r-1', swapTx: 'javascript:alert(1)' }
      return new Response(JSON.stringify({ messages: [message(1, 1764929100, body)], links: { next: null } }))
    }) as typeof fetch
    const markdown = await runLive({ env: env(), fetch: bad, write: () => {} })
    expect(markdown).toContain('| r-1 | javascript:alert(1) | no link |')
  })

  it('names the missing topic and does not fetch it', async () => {
    const seen: string[] = []
    const spy = (async (url: string | URL | Request) => {
      seen.push(String(url))
      return mirrorFetch(url)
    }) as typeof fetch
    const run = runLive({ env: env({ TOPIC_LEDGER: undefined }), fetch: spy, write: () => {} })
    await expect(run).rejects.toThrow('MISSING: TOPIC_LEDGER')
    expect(seen.some((url) => url.includes('/0.0.1003/'))).toBe(false)
  })
})
