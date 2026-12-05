import { beforeEach, describe, expect, it, vi } from 'vitest'
import * as protocolMirror from '@ghost/protocol/mirror'
import type { GameId } from '@ghost/protocol/types'
import { verifyRound } from '@ghost/protocol/verify'
import valid from '@ghost/protocol/fixtures/valid.json'
import { env } from './env'
import { clearMirrorCache, fetchVerifyInput, getTransaction } from './mirror'

vi.mock('@ghost/protocol/mirror', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@ghost/protocol/mirror')>()
  return { ...actual, fetchTopicMessages: vi.fn(), fetchTransaction: vi.fn() }
})

const RACE_ID = 'r-2026-12-05T10:05Z' as GameId
const GHOST = 'moth.example.eth'
const TOPICS = { commits: '0.0.1001', rounds: '0.0.1002' }
const TX_ID = '0.0.123@1764929110.000000000'
// RACE_ID opens at 10:05:00Z; the rounds read starts two minutes earlier (SEAL_LEAD_SECONDS plus 60 s slack).
const OPEN_S = 1796465100
const WINDOW_FROM = OPEN_S - 120
const OUT_OF_WINDOW = 1796464000

const fetchTopicMessages = vi.mocked(protocolMirror.fetchTopicMessages)
const fetchTransaction = vi.mocked(protocolMirror.fetchTransaction)

// Like the Mirror Node, honours timestamp=gte:<seconds> so a windowed read sees only its window.
function pageFetch(pages: Record<string, unknown>): typeof fetch {
  return (async (input: string | URL | Request) => {
    const url = String(input)
    const topic = /\/topics\/([\d.]+)\/messages/.exec(url)?.[1] ?? ''
    const body = pages[topic] as { messages: { consensus_timestamp: string }[] } | undefined
    if (body === undefined) return new Response('not found', { status: 404 })
    const from = /timestamp=gte:(\d+)/.exec(url)?.[1]
    const messages = from === undefined ? body.messages : body.messages.filter((m) => Number(m.consensus_timestamp.split('.')[0]) >= Number(from))
    return new Response(JSON.stringify({ ...body, messages }), { status: 200 })
  }) as typeof fetch
}

const decode = (m: { message: string }) => JSON.parse(Buffer.from(m.message, 'base64').toString())
const at = (sequence: number, seconds: number, body: unknown) => ({
  consensus_timestamp: `${seconds}.000000000`,
  sequence_number: sequence,
  message: Buffer.from(JSON.stringify(body)).toString('base64'),
})

function encodedMessage(sequence: number, body: unknown) {
  return {
    consensus_timestamp: `1796465${String(sequence).padStart(3, '0')}.000000000`,
    sequence_number: sequence,
    message: Buffer.from(JSON.stringify(body)).toString('base64'),
  }
}

beforeEach(() => {
  vi.clearAllMocks()
  clearMirrorCache()
})

describe('fetchVerifyInput', () => {
  it('reads both topics from the configured mirror', async () => {
    fetchTopicMessages.mockResolvedValue([])
    await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(fetchTopicMessages).toHaveBeenCalledWith(env.mirrorUrl, '0.0.1001', expect.any(Object))
    expect(fetchTopicMessages).toHaveBeenCalledWith(env.mirrorUrl, '0.0.1002', expect.any(Object))
  })

  it('reads commits whole and the rounds topic from two minutes before the open', async () => {
    fetchTopicMessages.mockResolvedValue([])
    await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    const opts = (topic: string) => fetchTopicMessages.mock.calls.find((c) => c[1] === topic)?.[2]
    expect(opts('0.0.1001')?.fromSeconds).toBeUndefined()
    expect(opts('0.0.1002')?.fromSeconds).toBe(WINDOW_FROM)
  })

  it('reads a fortune round whole, since its ID carries no open time', async () => {
    fetchTopicMessages.mockResolvedValue([])
    await fetchVerifyInput({ id: 'f-2026-12-05T10:05Z' as GameId, ghost: GHOST, topics: TOPICS })
    expect(fetchTopicMessages.mock.calls.find((c) => c[1] === '0.0.1002')?.[2]?.fromSeconds).toBeUndefined()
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
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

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
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.input.ghost).toBe(GHOST)
    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.ok).toBe(true)
  })

  it('reports a payload that does not parse as unparsed, not as input', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const bad = encodedMessage(99, { v: 1, type: 'commit', id: RACE_ID })
    const fetchFn = pageFetch({ '0.0.1001': { messages: [...valid.commits.messages, bad] }, '0.0.1002': valid.rounds })
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.unparsed).toHaveLength(1)
    expect(read.unparsed[0]).toMatchObject({
      ref: { topicId: '0.0.1001', sequence: 99, consensusTimestamp: bad.consensus_timestamp },
    })
    expect(read.unparsed[0]!.reason).not.toBe('')
    expect(read.input.commits.map((c) => c.ref.sequence)).not.toContain(99)
  })

  it('cannot pass a tampered round on the strength of a correct copy outside the window', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const result = valid.rounds.messages.find((m) => decode(m).type === 'result')!
    const correct = decode(result)
    const tampered = at(result.sequence_number, Number(result.consensus_timestamp.split('.')[0]), { ...correct, ghostCorrect: !correct.ghostCorrect })
    const rounds = { messages: [at(0, OUT_OF_WINDOW, correct), ...valid.rounds.messages.map((m) => (m === result ? tampered : m))] }
    const fetchFn = pageFetch({ '0.0.1001': valid.commits, '0.0.1002': rounds })
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.input.result?.ref.sequence).toBe(result.sequence_number)
    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.ok).toBe(false)
    expect(report.rules.find((r) => r.rule === 'quotes_match_result')).toMatchObject({ ok: false, reason: 'result_mismatch' })
  })

  it('still fails single_commit when the commit is missing from the commits topic', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const fetchFn = pageFetch({ '0.0.1001': { messages: [] }, '0.0.1002': valid.rounds })
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.rules.find((r) => r.rule === 'single_commit')).toMatchObject({ ok: false, reason: 'no_commit' })
  })

  it('reads a second commit posted long before the round and still fails single_commit', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const commit = valid.commits.messages[0]!
    const earlier = at(0, OUT_OF_WINDOW, decode(commit))
    const fetchFn = pageFetch({ '0.0.1001': { messages: [earlier, ...valid.commits.messages] }, '0.0.1002': valid.rounds })
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.rules.find((r) => r.rule === 'single_commit')).toMatchObject({ ok: false, reason: 'duplicate_commit' })
  })

  it('reads a commit posted an early lead before the open, then the duplicate void result just after it', async () => {
    const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
    const commit = decode(valid.commits.messages[0]!)
    const early = OPEN_S - 100
    const voided = { v: 1, type: 'result', id: RACE_ID, status: 'void', reason: 'duplicate_commit' }
    const commits = { messages: [at(1, early, commit)] }
    const rounds = { messages: [at(2, early + 1, voided)] }
    const fetchFn = pageFetch({ '0.0.1001': commits, '0.0.1002': rounds })
    fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, { ...opts, fetch: fetchFn }))

    const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
    expect(read.input.result?.message).toMatchObject({ status: 'void', reason: 'duplicate_commit' })
    const report = await verifyRound({ ...read.input, swap: null })
    expect(report.rules.find((r) => r.rule === 'quotes_match_result')).toMatchObject({ ok: true, reason: 'ok' })
  })

  it.each(['r-2026-12-05T25:00Z', 'r-2026-02-30T10:00Z', 'r-2026-12-05T24:00Z'])(
    'rejects the impossible round ID %s before any Mirror read',
    async (id) => {
      await expect(fetchVerifyInput({ id: id as GameId, ghost: GHOST, topics: TOPICS })).rejects.toThrow(`Not a round ID: ${id}`)
      expect(fetchTopicMessages).not.toHaveBeenCalled()
    },
  )

  describe('page cache', () => {
    // Closed history: page one links to a second page, and the second page is the live tail with no link.
    function mirrorNet(closed: boolean) {
      return vi.fn(async (input: string | URL | Request) => {
        const url = String(input)
        if (url.includes('sequencenumber=')) return Response.json({ messages: [], links: { next: null } })
        const topic = /\/topics\/([\d.]+)\/messages/.exec(url)![1]
        const messages = topic === TOPICS.commits ? valid.commits.messages : valid.rounds.messages
        const next = closed ? `/api/v1/topics/${topic}/messages?order=asc&sequencenumber=gt:1&limit=100` : null
        return Response.json({ messages, links: { next } })
      })
    }
    const firstPageCalls = (net: { mock: { calls: unknown[][] } }) =>
      net.mock.calls.filter(([u]) => !String(u).includes('sequencenumber=')).length

    async function readTwice(net: ReturnType<typeof mirrorNet>, times: number[]) {
      const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
      fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, opts))
      vi.stubGlobal('fetch', net)
      const now = vi.spyOn(Date, 'now')
      try {
        for (const t of times) {
          now.mockReturnValue(t)
          await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
        }
      } finally {
        now.mockRestore()
        vi.unstubAllGlobals()
      }
    }

    it('reuses a closed page within 5 seconds instead of calling the network again', async () => {
      const net = mirrorNet(true)
      await readTwice(net, [1_000_000, 1_004_999])
      expect(firstPageCalls(net)).toBe(2)
    })

    it('fetches a closed page again once 5 seconds have passed', async () => {
      const net = mirrorNet(true)
      await readTwice(net, [1_000_000, 1_005_000])
      expect(firstPageCalls(net)).toBe(4)
    })

    it('never caches the live tail, so a reveal or result posted on it is seen on the next read', async () => {
      const net = mirrorNet(false)
      await readTwice(net, [1_000_000, 1_000_001])
      expect(firstPageCalls(net)).toBe(4)
    })

    it('does not cache a non-OK response, so the next read asks the Mirror Node again', async () => {
      const actual = await vi.importActual<typeof protocolMirror>('@ghost/protocol/mirror')
      fetchTopicMessages.mockImplementation((url, topic, opts) => actual.fetchTopicMessages(url, topic, opts))
      const net = vi.fn(async (input: string | URL | Request) => {
        if (/\/topics\/0\.0\.1001\//.test(String(input))) return new Response('{}', { status: 404 })
        return Response.json({ messages: valid.rounds.messages, links: { next: null } })
      })
      vi.stubGlobal('fetch', net)
      try {
        await expect(fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })).rejects.toThrow('not found')
        net.mockImplementation(pageFetch({ '0.0.1001': valid.commits, '0.0.1002': valid.rounds }))
        const read = await fetchVerifyInput({ id: RACE_ID, ghost: GHOST, topics: TOPICS })
        expect(read.input.commits).toHaveLength(1)
      } finally {
        vi.unstubAllGlobals()
      }
    })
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
