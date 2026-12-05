import { readFileSync } from 'node:fs'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  MirrorError,
  buildVerifyInput,
  fetchMessageBySequence,
  fetchTopicMessages,
  fetchTransaction,
  toMirrorTxId,
  type MirrorMessage,
} from './mirror.js'

const dir = new URL('../test/mirror/', import.meta.url)
const load = <T>(name: string): T => JSON.parse(readFileSync(new URL(name, dir), 'utf8')) as T

const MIRROR = 'https://testnet.mirrornode.hedera.com'
const COMMITS = '0.0.5001'

type Reply = { status: number; body?: unknown } | 'network'

function fakeFetch(replies: Reply[]) {
  const urls: string[] = []
  const handler = async (input: string | URL | Request) => {
    urls.push(String(input))
    const reply = replies[Math.min(urls.length - 1, replies.length - 1)] as Reply
    if (reply === 'network') throw new TypeError('fetch failed')
    return new Response(reply.body === undefined ? null : JSON.stringify(reply.body), { status: reply.status })
  }
  return { fetch: handler as unknown as typeof fetch, urls }
}

function routedFetch(topics: Record<string, unknown[]>) {
  const urls: string[] = []
  const handler = async (input: string | URL | Request) => {
    const url = String(input)
    urls.push(url)
    const topic = /\/topics\/(\d+\.\d+\.\d+)\/messages/.exec(url)?.[1] ?? ''
    return new Response(JSON.stringify({ messages: topics[topic] ?? [], links: { next: null } }), { status: 200 })
  }
  return { fetch: handler as unknown as typeof fetch, urls }
}

function plainFetch(status: number, body?: unknown) {
  const urls: string[] = []
  const handler = async (input: string | URL | Request) => {
    urls.push(String(input))
    return { ok: status < 400, status, json: async () => body }
  }
  return { fetch: handler as unknown as typeof fetch, urls }
}

function txBody(transfers: unknown) {
  return {
    transactions: [
      { transaction_id: '0.0.7001-1764929110-000000001', consensus_timestamp: '1764929110.000000001', result: 'SUCCESS', transfers },
    ],
  }
}

afterEach(() => vi.useRealTimers())

describe('toMirrorTxId', () => {
  it('converts the message form to the REST and HashScan form', () => {
    expect(toMirrorTxId('0.0.1234@1764929110.000000001')).toBe('0.0.1234-1764929110-000000001')
  })

  it.each([
    '0.0.1234-1764929110-000000001',
    '0.0.1234@1764929110',
    '0.0.1234@1764929110.1',
    '0.0.x@1764929110.000000001',
    '',
  ])('throws TypeError for %s', (txId) => {
    expect(() => toMirrorTxId(txId)).toThrow(TypeError)
  })
})

describe('fetchTopicMessages', () => {
  it('follows links.next across two pages in order', async () => {
    const { fetch, urls } = fakeFetch([
      { status: 200, body: load('commits-page-1.json') },
      { status: 200, body: load('commits-page-2.json') },
    ])
    const messages = await fetchTopicMessages(MIRROR, COMMITS, { fetch })
    expect(messages.map((m) => m.sequence)).toEqual([1, 2])
    expect(messages.map((m) => (m.body as { type: string }).type)).toEqual(['commit', 'reveal'])
    expect(urls).toHaveLength(2)
    expect(urls[0]).toContain('order=asc')
    expect(urls[0]).not.toContain('sequencenumber')
    expect(urls[1]).toBe(`${MIRROR}/api/v1/topics/${COMMITS}/messages?order=asc&sequencenumber=gt:1&limit=100`)
  })

  it('sends sequencenumber only after a positive cursor', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: load('commits-page-2.json') }])
    await fetchTopicMessages(MIRROR, COMMITS, { fetch, afterSequence: 1 })
    expect(urls[0]).toBe(`${MIRROR}/api/v1/topics/${COMMITS}/messages?order=asc&sequencenumber=gt:1&limit=100`)
  })

  it('truncates to limit and stops fetching', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: load('commits-page-1.json') }])
    const messages = await fetchTopicMessages(MIRROR, COMMITS, { fetch, limit: 1 })
    expect(messages).toHaveLength(1)
    expect(urls).toHaveLength(1)
  })

  it('passes afterSequence into the query', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: { messages: [], links: { next: null } } }])
    await fetchTopicMessages(MIRROR, COMMITS, { fetch, afterSequence: 5 })
    expect(urls[0]).toContain('sequencenumber=gt:5')
  })

  it('passes fromSeconds as a consensus lower bound', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: { messages: [], links: { next: null } } }])
    await fetchTopicMessages(MIRROR, COMMITS, { fetch, fromSeconds: 1796465040 })
    expect(urls[0]).toBe(`${MIRROR}/api/v1/topics/${COMMITS}/messages?order=asc&timestamp=gte:1796465040&limit=100`)
  })

  it('rejects a fractional fromSeconds before any request', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: { messages: [], links: { next: null } } }])
    await expect(fetchTopicMessages(MIRROR, COMMITS, { fetch, fromSeconds: 1.5 })).rejects.toThrow(TypeError)
    expect(urls).toHaveLength(0)
  })

  it('throws not_found on 404', async () => {
    const { fetch } = fakeFetch([{ status: 404 }])
    await expect(fetchTopicMessages(MIRROR, COMMITS, { fetch })).rejects.toMatchObject({ kind: 'not_found', status: 404 })
  })

  it('stops with bad_response when links.next repeats a page', async () => {
    const page = { messages: [], links: { next: `/api/v1/topics/${COMMITS}/messages?x=1` } }
    const { fetch, urls } = fakeFetch([{ status: 200, body: page }])
    await expect(fetchTopicMessages(MIRROR, COMMITS, { fetch })).rejects.toMatchObject({ kind: 'bad_response' })
    expect(urls).toHaveLength(2)
  })

  it('refuses a links.next that points at another origin or another topic', async () => {
    for (const next of ['https://evil.example/api/v1/topics/0.0.5001/messages?x=1', '/api/v1/topics/0.0.9999/messages?x=1', '//evil.example/api/v1/topics/0.0.5001/messages']) {
      const { fetch, urls } = fakeFetch([{ status: 200, body: { messages: [], links: { next } } }])
      await expect(fetchTopicMessages(MIRROR, COMMITS, { fetch })).rejects.toMatchObject({ kind: 'bad_response' })
      expect(urls).toHaveLength(1)
    }
  })

  it('rejects a topic ID that is not 0.0.N before any request', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: { messages: [], links: { next: null } } }])
    await expect(fetchTopicMessages(MIRROR, '0.0.5001/../../x', { fetch })).rejects.toThrow(TypeError)
    await expect(fetchMessageBySequence(MIRROR, '0.0.5001?x=1', 1, { fetch })).rejects.toThrow(TypeError)
    expect(urls).toHaveLength(0)
  })

  it('returns an undecodable payload as a skipped message, keeping its sequence', async () => {
    const page = { messages: [{ sequence_number: 1, consensus_timestamp: '1.000000001', message: '%%%' }], links: { next: null } }
    const { fetch } = fakeFetch([{ status: 200, body: page }])
    const [m] = await fetchTopicMessages(MIRROR, COMMITS, { fetch })
    expect(m).toMatchObject({ sequence: 1, body: null })
    expect(m?.bodyError).toBeTruthy()
  })

  it('returns base64 that is not JSON as a skipped message', async () => {
    const message = Buffer.from('not json').toString('base64')
    const page = { messages: [{ sequence_number: 1, consensus_timestamp: '1.000000001', message }], links: { next: null } }
    const { fetch } = fakeFetch([{ status: 200, body: page }])
    const [m] = await fetchTopicMessages(MIRROR, COMMITS, { fetch })
    expect(m).toMatchObject({ sequence: 1, body: null })
    expect(m?.bodyError).toBeTruthy()
  })

  it('keeps a garbage message in the middle of a page in order and still reads the rest', async () => {
    const first = load<{ messages: unknown[] }>('commits-page-1.json').messages[0]
    const last = load<{ messages: unknown[] }>('commits-page-2.json').messages[0]
    const garbage = { sequence_number: 99, consensus_timestamp: '9.000000001', message: '%%%' }
    const page = { messages: [first, garbage, last], links: { next: null } }
    const { fetch } = fakeFetch([{ status: 200, body: page }])
    const messages = await fetchTopicMessages(MIRROR, COMMITS, { fetch })
    expect(messages.map((m) => m.sequence)).toEqual([1, 99, 2])
    expect(messages.map((m) => m.bodyError === undefined)).toEqual([true, false, true])
    expect((messages[2]?.body as { type: string }).type).toBe('reveal')
  })

  it('still fails the page on a malformed envelope', async () => {
    const page = { messages: [{ sequence_number: 'one', consensus_timestamp: '1.000000001', message: '' }], links: { next: null } }
    const { fetch } = fakeFetch([{ status: 200, body: page }])
    await expect(fetchTopicMessages(MIRROR, COMMITS, { fetch })).rejects.toMatchObject({ kind: 'bad_response' })
  })

  it('still fails the page on a transport error after a garbage message', async () => {
    const page = { messages: [{ sequence_number: 1, consensus_timestamp: '1.000000001', message: '%%%' }], links: { next: '/api/v1/topics/0.0.5001/messages?x=1' } }
    const { fetch } = fakeFetch([{ status: 200, body: page }, { status: 503 }])
    await expect(fetchTopicMessages(MIRROR, COMMITS, { fetch })).rejects.toMatchObject({ kind: 'server' })
  })
})

describe('fetchMessageBySequence', () => {
  it('returns the decoded message', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: load('message.json') }])
    const m = await fetchMessageBySequence(MIRROR, COMMITS, 1, { fetch })
    expect(m).toMatchObject({ sequence: 1, topicId: COMMITS, consensusTimestamp: '1764928740.123456789' })
    expect(m?.body).toMatchObject({ type: 'commit', id: 'r-2025-12-05T10:00Z' })
    expect(urls).toEqual([`${MIRROR}/api/v1/topics/${COMMITS}/messages/1`])
  })

  it('returns null on 404 after one request', async () => {
    const { fetch, urls } = fakeFetch([{ status: 404 }])
    expect(await fetchMessageBySequence(MIRROR, COMMITS, 99, { fetch })).toBeNull()
    expect(urls).toHaveLength(1)
  })

  it('retries 503 three times, then throws server', async () => {
    vi.useFakeTimers()
    const { fetch, urls } = fakeFetch([{ status: 503 }])
    const failed = fetchMessageBySequence(MIRROR, COMMITS, 1, { fetch }).catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    const err = await failed
    expect(err).toBeInstanceOf(MirrorError)
    expect(err).toMatchObject({ kind: 'server', status: 503 })
    expect(urls).toHaveLength(4)
  })

  it('recovers when a retry succeeds', async () => {
    vi.useFakeTimers()
    const { fetch, urls } = fakeFetch([{ status: 503 }, { status: 200, body: load('message.json') }])
    const done = fetchMessageBySequence(MIRROR, COMMITS, 1, { fetch })
    await vi.runAllTimersAsync()
    expect((await done)?.sequence).toBe(1)
    expect(urls).toHaveLength(2)
  })

  it('retries network errors and throws network', async () => {
    vi.useFakeTimers()
    const { fetch, urls } = fakeFetch(['network'])
    const failed = fetchMessageBySequence(MIRROR, COMMITS, 1, { fetch }).catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    expect(await failed).toMatchObject({ kind: 'network' })
    expect(urls).toHaveLength(4)
  })

  it('accepts a response-like object that is not a global Response', async () => {
    const { fetch, urls } = plainFetch(200, load('message.json'))
    const m = await fetchMessageBySequence(MIRROR, COMMITS, 1, { fetch })
    expect(m?.sequence).toBe(1)
    expect(urls).toHaveLength(1)
  })

  it('returns null for a 404 response-like object after one request', async () => {
    const { fetch, urls } = plainFetch(404)
    expect(await fetchMessageBySequence(MIRROR, COMMITS, 99, { fetch })).toBeNull()
    expect(urls).toHaveLength(1)
  })

  it('retries a 503 response-like object and throws MirrorError server', async () => {
    vi.useFakeTimers()
    const { fetch, urls } = plainFetch(503)
    const failed = fetchMessageBySequence(MIRROR, COMMITS, 1, { fetch }).catch((e: unknown) => e)
    await vi.runAllTimersAsync()
    expect(await failed).toMatchObject({ kind: 'server', status: 503 })
    expect(urls).toHaveLength(4)
  })
})

describe('fetchTransaction', () => {
  it('returns result and transfers', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: load('transaction.json') }])
    const tx = await fetchTransaction(MIRROR, '0.0.7001-1764929110-000000001', { fetch })
    expect(tx).toEqual({
      transactionId: '0.0.7001-1764929110-000000001',
      consensusTimestamp: '1764929110.000000001',
      result: 'SUCCESS',
      transfers: [
        { account: '0.0.7001', amount: '-500000000' },
        { account: '0.0.98', amount: '500000000' },
      ],
    })
    expect(urls).toEqual([`${MIRROR}/api/v1/transactions/0.0.7001-1764929110-000000001`])
  })

  it('returns null on 404 after one request', async () => {
    const { fetch, urls } = fakeFetch([{ status: 404 }])
    expect(await fetchTransaction(MIRROR, '0.0.7001-1764929110-000000001', { fetch })).toBeNull()
    expect(urls).toHaveLength(1)
  })

  it('rejects message-form IDs instead of requesting them', async () => {
    const { fetch, urls } = fakeFetch([{ status: 200, body: load('transaction.json') }])
    await expect(fetchTransaction(MIRROR, '0.0.7001@1764929110.000000001', { fetch })).rejects.toThrow(TypeError)
    expect(urls).toHaveLength(0)
  })

  it.each([
    ['empty object', {}],
    ['missing account', [{ amount: 1 }]],
    ['missing amount', [{ account: '0.0.98' }]],
    ['null entry', [null]],
    ['fractional amount', [{ account: '0.0.98', amount: 1.5 }]],
    ['non-numeric string amount', [{ account: '0.0.98', amount: 'undefined' }]],
    ['numeric account', [{ account: 98, amount: 1 }]],
  ])('throws bad_response for a malformed transfer: %s', async (_label, transfers) => {
    const { fetch, urls } = plainFetch(200, txBody(transfers))
    await expect(fetchTransaction(MIRROR, '0.0.7001-1764929110-000000001', { fetch })).rejects.toMatchObject({ kind: 'bad_response' })
    expect(urls).toHaveLength(1)
  })

  it.each([
    ['null transaction', { transactions: [null] }],
    ['transactions not a list', { transactions: 'x' }],
    ['null body', null],
  ])('throws bad_response for %s', async (_label, body) => {
    const { fetch } = plainFetch(200, body)
    await expect(fetchTransaction(MIRROR, '0.0.7001-1764929110-000000001', { fetch })).rejects.toMatchObject({ kind: 'bad_response' })
  })

  it('accepts string amounts and a plain-object response', async () => {
    const { fetch } = plainFetch(200, txBody([{ account: '0.0.98', amount: '-42' }]))
    const tx = await fetchTransaction(MIRROR, '0.0.7001-1764929110-000000001', { fetch })
    expect(tx?.transfers).toEqual([{ account: '0.0.98', amount: '-42' }])
  })
})

describe('buildVerifyInput', () => {
  it('matches the race fixture end to end', async () => {
    const fixture = load<{ id: string; topics: { commits: string; rounds: string }; commits: unknown[]; rounds: unknown[]; expected: unknown }>(
      'mirror-race.json',
    )
    const { fetch } = routedFetch({ [fixture.topics.commits]: fixture.commits, [fixture.topics.rounds]: fixture.rounds })
    const commits = await fetchTopicMessages(MIRROR, fixture.topics.commits, { fetch })
    const rounds = await fetchTopicMessages(MIRROR, fixture.topics.rounds, { fetch })
    expect(buildVerifyInput(commits, rounds, fixture.id)).toEqual(fixture.expected)
  })

  it('matches the fortune fixture', async () => {
    const fixture = load<{ id: string; topics: { commits: string; rounds: string }; commits: unknown[]; rounds: unknown[]; expected: unknown }>(
      'mirror-fortune.json',
    )
    const { fetch } = routedFetch({ [fixture.topics.commits]: fixture.commits, [fixture.topics.rounds]: fixture.rounds })
    const commits = await fetchTopicMessages(MIRROR, fixture.topics.commits, { fetch })
    const rounds = await fetchTopicMessages(MIRROR, fixture.topics.rounds, { fetch })
    expect(buildVerifyInput(commits, rounds, fixture.id)).toEqual(fixture.expected)
  })

  it('keeps both commits for one ID so rule 1 can fail', () => {
    const { id, expected } = load<{ id: string; expected: { commits: { message: unknown }[] } }>('mirror-race.json')
    const commit = expected.commits[0]?.message
    const at = (sequence: number): MirrorMessage => ({ topicId: COMMITS, sequence, consensusTimestamp: '1.000000001', body: commit })
    const input = buildVerifyInput([at(1), at(3)], [], id)
    expect(input.commits.map((c) => c.ref.sequence)).toEqual([1, 3])
    expect(input.reveal).toBeNull()
    expect(input.result).toBeNull()
  })

  it('never takes a skipped or unparseable message as evidence', () => {
    const fixture = load<{ id: string; expected: { commits: { message: unknown }[] } }>('mirror-race.json')
    const commit = fixture.expected.commits[0]?.message
    const skipped: MirrorMessage = { topicId: COMMITS, sequence: 1, consensusTimestamp: '1.000000001', body: null, bodyError: 'x' }
    const typedOnly: MirrorMessage = { topicId: COMMITS, sequence: 2, consensusTimestamp: '1.000000002', body: { type: 'commit', id: fixture.id } }
    const real: MirrorMessage = { topicId: COMMITS, sequence: 3, consensusTimestamp: '1.000000003', body: commit }
    const input = buildVerifyInput([skipped, typedOnly, real], [], fixture.id)
    expect(input.commits.map((c) => c.ref.sequence)).toEqual([3])
  })

  it('ignores messages for other IDs and other types', () => {
    const fixture = load<{ id: string; expected: unknown }>('mirror-race.json')
    const other = { ...(fixture.expected as { commits: { message: object }[] }).commits[0]?.message ?? {}, id: 'r-2025-12-05T10:05Z' }
    const pick = { type: 'pick', id: fixture.id }
    const input = buildVerifyInput(
      [{ topicId: COMMITS, sequence: 1, consensusTimestamp: '1.000000001', body: other }],
      [{ topicId: '0.0.5002', sequence: 2, consensusTimestamp: '2.000000001', body: pick }],
      fixture.id,
    )
    expect(input.commits).toEqual([])
    expect(input.quotes).toEqual([])
    expect(input.swap).toBeNull()
  })
})

describe.skipIf(!process.env.MIRROR_LIVE)('live mirror node', () => {
  it('serves the fixture page shape', async () => {
    const url = process.env.MIRROR_NODE_URL ?? MIRROR
    const topic = process.env.TOPIC_COMMITS ?? ''
    const messages = await fetchTopicMessages(url, topic, { limit: 2 })
    expect(messages.length).toBeGreaterThan(0)
    expect(messages[0]).toMatchObject({ topicId: topic, sequence: expect.any(Number) })
  })
})
