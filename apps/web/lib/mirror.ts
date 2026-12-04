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
import type { GameId, HcsRef } from '@ghost/protocol/types'
import type { VerifyInput } from '@ghost/protocol/verify'
import { env } from './env'
import { hashscanTopic } from './links'

export type UnparsedPayload = { ref: HcsRef; reason: string }

export type VerifyRead = {
  input: Omit<VerifyInput, 'swap'>
  unparsed: UnparsedPayload[]
}

export async function fetchVerifyInput(args: {
  id: GameId
  ghost: string
  topics: { commits: string; rounds: string }
}): Promise<VerifyRead> {
  const [commits, rounds] = await Promise.all([
    fetchTopicMessages(env.mirrorUrl, args.topics.commits),
    fetchTopicMessages(env.mirrorUrl, args.topics.rounds),
  ])
  const unparsed: UnparsedPayload[] = []
  const commitsOk = keepParsed(commits, unparsed)
  const roundsOk = keepParsed(rounds, unparsed)
  const built = buildVerifyInput(commitsOk, roundsOk, args.id)
  return {
    input: {
      id: built.id,
      ghost: built.ghost,
      commits: built.commits,
      reveal: built.reveal,
      quotes: built.quotes,
      result: built.result,
    },
    unparsed,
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
