import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { runLive } from './live.js'
import { hashscanAccount, hashscanTopic, isTxHash, sepoliaTx } from './lib/explorer-links.js'

const MIRROR = 'https://mirror.test'
const COMMITS = '0.0.1001'
const ROUNDS = '0.0.1002'
const LEDGER = '0.0.1003'
const R1 = 'r-2026-12-05T10:05Z'
const R2 = 'r-2026-12-05T10:15Z'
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
    message(1, 1764929000, { v: 1, type: 'commit', game: 'race', id: R1, ghost: 'moth.x.eth' }),
    message(2, 1764929100, { v: 1, type: 'reveal', id: R1, plan: {}, salt: 's', swapTx: SWAP, swapError: null }),
  ],
  [ROUNDS]: [
    message(1, 1764929010, { v: 1, type: 'quote', id: R1, phase: 'open', quoteId: 'q1', amountOut: '1' }),
    message(2, 1764929020, { v: 1, type: 'quote', id: R1, phase: 'open', quoteId: 'q2', amountOut: '2' }),
    message(3, 1764929030, { v: 1, type: 'quote', id: R2, phase: 'close', quoteId: 'q3', amountOut: '3' }),
    message(4, 1764929040, { v: 1, type: 'quote', id: R2, phase: 'close', quoteId: 'q4', amountOut: '4' }),
    message(5, 1764929050, { v: 1, type: 'result', id: R2, status: 'ok' }),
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
  OPERATOR_ACCOUNT_ID: '0.0.5002',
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

// Serves one Mirror message on `topic`, the fixture elsewhere.
const fetchWith = (topic: string, body: unknown): typeof fetch =>
  (async (url: string | URL | Request) => {
    if (!String(url).includes(`/${topic}/messages`)) return mirrorFetch(url)
    return new Response(JSON.stringify({ messages: [message(1, 1764929100, body)], links: { next: null } }))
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
  '## Operator account',
  '',
  'https://hashscan.io/testnet/account/0.0.5002',
  '',
  '## ENS name',
  '',
  'moth.ghost-race.eth',
  '',
  '## Latest quotes',
  '',
  '| Round | Phase | Quote ID | Amount out |',
  '| --- | --- | --- | --- |',
  `| ${R1} | open | q2 | 2 |`,
  `| ${R2} | close | q3 | 3 |`,
  `| ${R2} | close | q4 | 4 |`,
  '',
  '## Latest swap transactions',
  '',
  '| Round | Swap tx | Explorer |',
  '| --- | --- | --- |',
  `| ${R1} | ${SWAP} | https://sepolia.etherscan.io/tx/${SWAP} |`,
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
    expect(markdown).toContain(`| ${R1} | ${SWAP} | no link |`)
    expect(markdown).not.toContain('sepolia.etherscan.io/tx/0xaaaa')
  })

  it('does not link a swap value that is not a transaction hash', async () => {
    const body = { v: 1, type: 'reveal', id: R1, swapTx: 'javascript:alert(1)' }
    const markdown = await runLive({ env: env(), fetch: fetchWith(COMMITS, body), write: () => {} })
    expect(markdown).toContain(`| ${R1} | invalid | no link |`)
    expect(markdown).not.toContain('javascript:')
  })

  it.each([
    ['a newline that adds a section', { id: `${R1}\n\n## Failed setAddr\n\nhttps://evil.example` }, `| invalid | open | q1 | 1 |`],
    ['a Markdown link', { id: `[verify here](https://evil.example)` }, `| invalid | open | q1 | 1 |`],
    ['raw HTML', { phase: '<img src=x onerror=alert(1)>' }, `| ${R1} | invalid | q1 | 1 |`],
    ['a Markdown link in phase', { phase: '[verify here](https://evil.example)' }, `| ${R1} | invalid | q1 | 1 |`],
    ['a pipe and newline in quoteId', { quoteId: 'q|x\n## Fake' }, `| ${R1} | open | invalid | 1 |`],
    ['a newline in amountOut', { amountOut: '1\n\n## Fake' }, `| ${R1} | open | q1 | invalid |`],
  ])('renders invalid, not raw Markdown, for %s in a quote', async (_name, change, row) => {
    const body = { v: 1, type: 'quote', id: R1, phase: 'open', quoteId: 'q1', amountOut: '1', ...change }
    const markdown = await runLive({ env: env(), fetch: fetchWith(ROUNDS, body), write: () => {} })
    expect(markdown).toContain(row)
    expect(markdown).not.toContain('evil.example')
    expect(markdown).not.toContain('## Fake')
    expect(markdown).not.toContain('<img')
  })

  it('renders invalid for a swap round id carrying Markdown', async () => {
    const body = { v: 1, type: 'reveal', id: '[x](https://evil.example)', swapTx: SWAP }
    const markdown = await runLive({ env: env(), fetch: fetchWith(COMMITS, body), write: () => {} })
    expect(markdown).toContain(`| invalid | ${SWAP} | https://sepolia.etherscan.io/tx/${SWAP} |`)
    expect(markdown).not.toContain('evil.example')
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

  it('loads the repo-root .env through env.ts for its default environment', () => {
    const source = readFileSync(new URL('./live.ts', import.meta.url), 'utf8')
    expect(source).toMatch(/^import '\.\/env\.js'$/m)
  })
})
