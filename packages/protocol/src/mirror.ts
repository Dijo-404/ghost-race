import type { CommitMessage, GameId, HcsRef, QuoteMessage, ResultMessage, RevealMessage } from './types.js'
import { parseMessage } from './messages.js'
import type { ConsensusMessage, VerifyInput } from './verify.js'

export interface MirrorMessage {
  sequence: number
  consensusTimestamp: string
  topicId: string
  body: unknown
  // Set when the payload is not base64 JSON; body is null then and the message is never evidence.
  bodyError?: string
}

export type MirrorErrorKind = 'not_found' | 'server' | 'network' | 'bad_response'

export class MirrorError extends Error {
  readonly kind: MirrorErrorKind
  readonly status?: number

  constructor(kind: MirrorErrorKind, message: string, status?: number) {
    super(message)
    this.name = 'MirrorError'
    this.kind = kind
    this.status = status
  }
}

const PAGE_SIZE = 100
const RETRIES = 3
const BACKOFF_MS = 250
const TX_ID = /^(0\.0\.\d+)@(\d+)\.(\d{9})$/
const MIRROR_TX_ID = /^0\.0\.\d+-\d+-\d{9}$/
const TOPIC_ID = /^\d+\.\d+\.\d+$/

function checkTopic(topicId: string): void {
  if (!TOPIC_ID.test(topicId)) throw new TypeError(`not a Hedera topic ID: ${topicId}`)
}

function followNext(next: string, mirrorUrl: string, topicId: string): string {
  const root = new URL(base(mirrorUrl) + '/')
  const url = new URL(next, root)
  if (url.origin !== root.origin || !url.pathname.startsWith(`/api/v1/topics/${topicId}/messages`)) {
    throw new MirrorError('bad_response', 'links.next leaves the mirror node topic')
  }
  return url.toString()
}

export function toMirrorTxId(txId: string): string {
  const m = TX_ID.exec(txId)
  if (!m) throw new TypeError(`not a Hedera transaction ID: ${txId}`)
  return `${m[1]}-${m[2]}-${m[3]}`
}

export async function fetchTopicMessages(
  mirrorUrl: string,
  topicId: string,
  opts: { afterSequence?: number; fromSeconds?: number; limit?: number; fetch?: typeof fetch } = {},
): Promise<MirrorMessage[]> {
  checkTopic(topicId)
  const fetchFn = opts.fetch ?? fetch
  const afterSequence = opts.afterSequence ?? 0
  // The Mirror Node answers 400 to sequencenumber=gt:0, so a first read sends no sequencenumber.
  const limit = opts.limit ?? Infinity
  if (opts.fromSeconds !== undefined && !Number.isSafeInteger(opts.fromSeconds)) {
    throw new TypeError(`fromSeconds must be whole seconds, got ${opts.fromSeconds}`)
  }
  const out: MirrorMessage[] = []
  const seen = new Set<string>()
  const after = afterSequence > 0 ? `&sequencenumber=gt:${afterSequence}` : ''
  const from = opts.fromSeconds === undefined ? '' : `&timestamp=gte:${opts.fromSeconds}`
  let url: string | null = `${base(mirrorUrl)}/api/v1/topics/${topicId}/messages?order=asc${after}${from}&limit=${PAGE_SIZE}`
  while (url !== null && out.length < limit) {
    if (seen.has(url)) throw new MirrorError('bad_response', 'links.next repeats a page')
    seen.add(url)
    const page = await getJson(url, fetchFn)
    if (page === undefined) throw new MirrorError('not_found', `topic ${topicId} not found`, 404)
    const { messages, next } = pageOf(page, url)
    for (const raw of messages) {
      if (out.length >= limit) break
      out.push(toMessage(raw, topicId))
    }
    url = next === null ? null : followNext(next, mirrorUrl, topicId)
  }
  return out
}

export async function fetchMessageBySequence(
  mirrorUrl: string,
  topicId: string,
  sequence: number,
  opts: { fetch?: typeof fetch } = {},
): Promise<MirrorMessage | null> {
  checkTopic(topicId)
  const raw = await getJson(`${base(mirrorUrl)}/api/v1/topics/${topicId}/messages/${sequence}`, opts.fetch ?? fetch)
  return raw === undefined ? null : toMessage(raw, topicId)
}

export interface MirrorTransaction {
  transactionId: string
  consensusTimestamp: string
  result: string
  transfers: { account: string; amount: string }[]
}

export async function fetchTransaction(
  mirrorUrl: string,
  txId: string,
  opts: { fetch?: typeof fetch } = {},
): Promise<MirrorTransaction | null> {
  if (!MIRROR_TX_ID.test(txId)) throw new TypeError(`expected 0.0.N-sec-nanos, got ${txId}`)
  const raw = await getJson(`${base(mirrorUrl)}/api/v1/transactions/${txId}`, opts.fetch ?? fetch)
  if (raw === undefined) return null
  const list = isObject(raw) ? raw.transactions : undefined
  if (!Array.isArray(list)) throw new MirrorError('bad_response', 'transactions is not a list')
  if (list.length === 0) return null
  const t = list[0]
  if (
    !isObject(t) ||
    typeof t.transaction_id !== 'string' ||
    typeof t.consensus_timestamp !== 'string' ||
    typeof t.result !== 'string' ||
    !Array.isArray(t.transfers)
  ) {
    throw new MirrorError('bad_response', 'transaction has an unexpected shape')
  }
  return {
    transactionId: t.transaction_id,
    consensusTimestamp: t.consensus_timestamp,
    result: t.result,
    transfers: t.transfers.map(transferOf),
  }
}

function transferOf(x: unknown): { account: string; amount: string } {
  const account = isObject(x) ? x.account : undefined
  const amount = isObject(x) ? amountOf(x.amount) : null
  if (typeof account !== 'string' || amount === null) {
    throw new MirrorError('bad_response', 'transfer has an unexpected shape')
  }
  return { account, amount }
}

function amountOf(v: unknown): string | null {
  if (typeof v === 'number' && Number.isSafeInteger(v)) return String(v)
  if (typeof v === 'string' && /^-?\d+$/.test(v)) return v
  return null
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

export function buildVerifyInput(commits: MirrorMessage[], rounds: MirrorMessage[], id: string): VerifyInput {
  const pick = <T>(list: MirrorMessage[], type: string): ConsensusMessage<T>[] =>
    list.filter((m) => isEvidence(m, type, id)).map((m) => ({ message: m.body as T, ref: refOf(m) }))
  const commitList = pick<CommitMessage>(commits, 'commit')
  return {
    id: id as GameId,
    ghost: commitList[0]?.message.ghost ?? '',
    commits: commitList,
    reveal: pick<RevealMessage>(commits, 'reveal')[0] ?? null,
    quotes: pick<QuoteMessage>(rounds, 'quote'),
    result: pick<ResultMessage>(rounds, 'result')[0] ?? null,
    swap: null,
  }
}

function base(mirrorUrl: string): string {
  return mirrorUrl.replace(/\/+$/, '')
}

function isEvidence(m: MirrorMessage, type: string, id: string): boolean {
  if (m.bodyError !== undefined) return false
  const b = m.body as { type?: unknown; id?: unknown } | null
  return b?.type === type && b.id === id && parseMessage(new TextEncoder().encode(JSON.stringify(m.body))).ok
}

function refOf(m: MirrorMessage): HcsRef {
  return {
    topicId: m.topicId,
    sequence: m.sequence,
    consensusTimestamp: m.consensusTimestamp,
    url: `https://hashscan.io/testnet/topic/${m.topicId}?s=${m.sequence}`,
  }
}

async function send(url: string, fetchFn: typeof fetch): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const last = attempt === RETRIES
    let res: Response
    try {
      res = await fetchFn(url)
    } catch (err) {
      if (last) throw new MirrorError('network', `Mirror Node unreachable: ${String(err)}`)
      await new Promise((done) => setTimeout(done, BACKOFF_MS * 2 ** attempt))
      continue
    }
    if (res.status < 500) return res
    if (last) throw new MirrorError('server', `Mirror Node returned ${res.status}`, res.status)
    await new Promise((done) => setTimeout(done, BACKOFF_MS * 2 ** attempt))
  }
}

async function getJson(url: string, fetchFn: typeof fetch): Promise<unknown> {
  const res = await send(url, fetchFn)
  if (res.status === 404) return undefined
  if (!res.ok) throw new MirrorError('bad_response', `Mirror Node returned ${res.status}`, res.status)
  try {
    return await res.json()
  } catch {
    throw new MirrorError('bad_response', 'Mirror Node body is not JSON', res.status)
  }
}

function pageOf(raw: unknown, url: string): { messages: unknown[]; next: string | null } {
  const page = raw as { messages?: unknown; links?: { next?: unknown } | null } | null
  const next = page?.links?.next ?? null
  if (!Array.isArray(page?.messages) || (next !== null && typeof next !== 'string')) {
    throw new MirrorError('bad_response', `unexpected page shape from ${url}`)
  }
  return { messages: page.messages, next }
}

function toMessage(raw: unknown, topicId: string): MirrorMessage {
  const r = raw as { sequence_number?: unknown; consensus_timestamp?: unknown; message?: unknown } | null
  if (typeof r?.sequence_number !== 'number' || typeof r.consensus_timestamp !== 'string' || typeof r.message !== 'string') {
    throw new MirrorError('bad_response', 'message has an unexpected shape')
  }
  return { sequence: r.sequence_number, consensusTimestamp: r.consensus_timestamp, topicId, ...decodeBody(r.message) }
}

function decodeBody(b64: string): Pick<MirrorMessage, 'body' | 'bodyError'> {
  try {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
    return { body: JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)) }
  } catch {
    return { body: null, bodyError: 'message is not base64-encoded JSON' }
  }
}
