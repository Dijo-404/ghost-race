import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as protocolMirror from '@ghost/protocol/mirror'
import type { GameId } from '@ghost/protocol/types'
import { verifyRound } from '@ghost/protocol/verify'
import valid from '@ghost/protocol/fixtures/valid.json'
import { env } from './env'
import { fetchVerifyInput, getTransaction } from './mirror'

vi.mock('@ghost/protocol/mirror', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ghost/protocol/mirror')>()
  return { ...actual, fetchTopicMessages: vi.fn(), fetchTransaction: vi.fn() }
})

const RACE_ID = 'r-2026-12-05T10:05Z' as GameId
const GHOST = 'moth.example.eth'
const TOPICS = { commits: '0.0.1001', rounds: '0.0.1002' }
const TX_ID = '0.0.123@1764929110.000000000'

const fetchTopicMessages = vi.mocked(protocolMirror.fetchTopicMessages)
const fetchTransaction = vi.mocked(protocolMirror.fetchTransaction)

function pageFetch(pages: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const topic = /\/topics\/([\d.]+)\/messages/.exec(String(input))?.[1] ?? ''
    const body = pages[topic]
    return body === undefined
      ? new Response('not found', { status: 404 })
      : new Response(JSON.stringify(body), { status: 200 })
  }) as typeof fetch
}

function encodedMessage(sequence: number, body: unknown) {
  return {
    consensus_timestamp: `1796465${String(sequence).padStart(3, '0')}.000000000`,
    sequence_number: sequence,
    message: Buffer.from(JSON.stringify(body)).toString('base64'),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
})

describe('fetchVerifyInput', () => {
  it('reads both topics from the configured mirror', async () => {
    fetchTopicMessages.mockResolvedValue([])
    await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(fetchTopicMessages).toHaveBeenCalledWith(env.mirrorUrl, '0.0.1001')
    expect(fetchTopicMessages).toHaveBeenCalledWith(env.mirrorUrl, '0.0.1002')
  })

  it('returns empty parts and no unparsed payloads for empty topics', async () => {
    fetchTopicMessages.mockResolvedValue([])
    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.input).toEqual({ id: RACE_ID, ghost: GHOST, commits: [], reveal: null, quotes: [], result: null })
    expect(read.unparsed).toEqual([])
  })

  it('builds the recorded round from the fixture and verifies it', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const fetchFn = pageFetch({ '0.0.1001': valid.commits, '0.0.1002': valid.rounds })
    fetchTopicMessages.mockImplementation((url, topic) => actual.fetchTopicMessages(url, topic, { fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.unparsed).toEqual([])
    expect(read.input.commits.map((c) => c.ref.sequence)).toEqual([1])
    expect(read.input.quotes.length).toBeGreaterThan(0)

    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.ok).toBe(true)
  })

  it('verifies the requested ghost even when a decoy commit comes first on the topic', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const validCommit = JSON.parse(Buffer.from(valid.commits.messages[0]!.message, 'base64').toString())
    const decoy = encodedMessage(0, { ...validCommit, ghost: 'decoy.eth' })
    const fetchFn = pageFetch({ '0.0.1001': { messages: [decoy, ...valid.commits.messages] }, '0.0.1002': valid.rounds })
    fetchTopicMessages.mockImplementation((url, topic) => actual.fetchTopicMessages(url, topic, { fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.input.ghost).toBe(GHOST)
    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.ok).toBe(true)
  })

  it('reports a payload that does not parse as unparsed, not as input', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const bad = encodedMessage(99, { v: 1, type: 'commit', id: RACE_ID })
    const fetchFn = pageFetch({ '0.0.1001': { messages: [...valid.commits.messages, bad] }, '0.0.1002': valid.rounds })
    fetchTopicMessages.mockImplementation((url, topic) => actual.fetchTopicMessages(url, topic, { fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.unparsed).toHaveLength(1)
    expect(read.unparsed[0]).toMatchObject({
      ref: { topicId: '0.0.1001', sequence: 99, consensusTimestamp: bad.consensus_timestamp },
    })
    expect(read.unparsed[0]!.reason).not.toBe('')
    expect(read.input.commits.map((c) => c.ref.sequence)).not.toContain(99)
  })
})

describe('getTransaction', () => {
  it('converts the transaction ID before calling the mirror reader', async () => {
    fetchTransaction.mockResolvedValue(null)
    await getTransaction(TX_ID)
    expect(fetchTransaction).toHaveBeenCalledWith(env.mirrorUrl, '0.0.123-1764929110-000000000')
  })

  it('returns the transaction when the mirror has it', async () => {
    const tx = { transactionId: '0.0.123-1764929110-000000000', consensusTimestamp: '1', result: 'SUCCESS', transfers: [] }
    fetchTransaction.mockResolvedValue(tx)
    await expect(getTransaction(TX_ID)).resolves.toEqual(tx)
  })

  it('returns null for a 404', async () => {
    fetchTransaction.mockResolvedValue(null)
    await expect(getTransaction(TX_ID)).resolves.toBeNull()
  })

  it('throws a retry message for a 503', async () => {
    fetchTransaction.mockRejectedValue(new protocolMirror.MirrorError('server', 'Mirror Node returned 503', 503))
    await expect(getTransaction(TX_ID)).rejects.toThrow('Mirror Node did not answer (HTTP 503). Try again.')
  })

  it('rejects a malformed transaction ID without calling the mirror', async () => {
    await expect(getTransaction('0.0.123-1764929110-000000000')).rejects.toThrow(TypeError)
    expect(fetchTransaction).not.toHaveBeenCalled()
  })
})
