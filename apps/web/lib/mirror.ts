import { parseMessage } from '@ghost/protocol/messages'
import {
  MirrorError,
  buildVerifyInput,
  fetchTopicMessages,
  fetchTransaction,
  toMirrorTxId,
  type MirrorMessage,
  type MirrorTransaction,
} from '@ghost/protocol/mirror'
import { SEAL_LEAD_SECONDS } from '@ghost/protocol/constants'
import type { GameId, HcsRef } from '@ghost/protocol/types'
import type { VerifyInput } from '@ghost/protocol/verify'
import { env } from './env'
import { hashscanTopic } from './links'

export type UnparsedPayload = { ref: HcsRef; reason: string }

export type VerifyRead = {
  input: Omit<VerifyInput, 'swap'>
  unparsed: UnparsedPayload[]
  // Every rounds message in the window, for readers that need picks as well as the verify rules.
  rounds: MirrorMessage[]
}

// Commits stay unbounded: rule 1 must see a second commit posted long before the round.
export async function fetchVerifyInput(args: {
  id: GameId
  ghost: string
  topics: { commits: string; rounds: string }
}): Promise<VerifyRead> {
  const fromSeconds = roundFrom(args.id)
  const [commits, rounds] = await Promise.all([
    fetchTopicMessages(env.mirrorUrl, args.topics.commits, { fetch: mirrorFetch as typeof fetch }),
    fetchTopicMessages(env.mirrorUrl, args.topics.rounds, { fetch: mirrorFetch as typeof fetch, fromSeconds }),
  ])
  const unparsed: UnparsedPayload[] = []
  const commitsOk = keepParsed(commits, unparsed)
  const roundsOk = keepParsed(rounds, unparsed)
  const built = buildVerifyInput(commitsOk, roundsOk, args.id)
  return {
    input: {
      id: built.id,
      ghost: args.ghost,
      commits: built.commits,
      reveal: built.reveal,
      quotes: built.quotes,
      result: built.result,
    },
    unparsed,
    rounds,
  }
}

export async function getTransaction(txId: string): Promise<MirrorTransaction | null> {
  const mirrorId = toMirrorTxId(txId)
  try {
    return await fetchTransaction(env.mirrorUrl, mirrorId)
  } catch (err) {
    if (err instanceof MirrorError && err.status !== undefined) {
      throw new Error(`Mirror Node did not answer (HTTP ${err.status}). Try again.`)
    }
    throw err
  }
}

// SEAL_LEAD_SECONDS plus 60 s: a duplicate_commit void result is posted just after a commit that can land a lead before open.
const WINDOW_MARGIN_S = SEAL_LEAD_SECONDS + 60
const PAGE_CACHE_MS = 5_000
const RACE_OPEN = /^r-(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})Z$/
const pageCache = new Map<string, { at: number; body: string }>()

// Quotes and the result are posted from the round's open onward, so the rounds read starts a margin before it.
// Fortune IDs carry no open time, so their rounds are read whole.
function roundFrom(id: string): number | undefined {
  const m = RACE_OPEN.exec(id)
  if (!m) return undefined
  // Date.parse rolls 2026-02-30 and 24:00 over to another time, so the round trip must give the ID back.
  const opened = Date.parse(`${m[1]}:00Z`)
  if (Number.isNaN(opened) || new Date(opened).toISOString().slice(0, 16) !== m[1]) throw new Error(`Not a round ID: ${id}`)
  return opened / 1000 - WINDOW_MARGIN_S
}

// Caches only closed pages (those with links.next) for a few seconds. The live tail and errors are fetched every time, since a reveal or result can land on the tail at any moment.
async function mirrorFetch(input: string | URL | Request): Promise<Response> {
  const url = String(input)
  const hit = pageCache.get(url)
  if (hit && Date.now() - hit.at < PAGE_CACHE_MS) return new Response(hit.body, { status: 200 })
  const res = await fetch(url)
  if (!res.ok) return res
  const body = await res.text()
  if (hasNext(body)) {
    if (pageCache.size > 200) pageCache.clear()
    pageCache.set(url, { at: Date.now(), body })
  }
  return new Response(body, { status: 200 })
}

function hasNext(body: string): boolean {
  try {
    return typeof JSON.parse(body)?.links?.next === 'string'
  } catch {
    return false
  }
}

export function clearMirrorCache(): void {
  pageCache.clear()
}

function keepParsed(list: MirrorMessage[], unparsed: UnparsedPayload[]): MirrorMessage[] {
  const kept: MirrorMessage[] = []
  for (const m of list) {
    const parsed = parseMessage(new TextEncoder().encode(JSON.stringify(m.body)))
    if (parsed.ok) {
      kept.push(m)
    } else {
      unparsed.push({
        // links.ts has no per-message helper yet, so the ref links to the topic.
        ref: {
          topicId: m.topicId,
          sequence: m.sequence,
          consensusTimestamp: m.consensusTimestamp,
          url: hashscanTopic(m.topicId),
        },
        reason: parsed.reason,
      })
    }
  }
  return kept
}
