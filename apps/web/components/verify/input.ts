import { buildVerifyInput, type MirrorMessage } from '@ghost/protocol/mirror'
import type { GameId } from '@ghost/protocol/types'
import type { VerifyInput } from '@ghost/protocol/verify'
import { getGhostTopics } from '../../lib/ens'
import { env } from '../../lib/env'
import { fetchVerifyInput, type UnparsedPayload } from '../../lib/mirror'

type RawMessage = { consensus_timestamp: string; message: string; sequence_number: number; topic_id: string }
export type RawFixture = { commits: { messages: RawMessage[] }; rounds: { messages: RawMessage[] } }

export type Round = { input: VerifyInput; unparsed: UnparsedPayload[] }

const GAME_ID = /^[rf]-[0-9A-Za-z:.-]+$/

function decode(m: RawMessage): MirrorMessage {
  const bytes = Uint8Array.from(atob(m.message), (c) => c.charCodeAt(0))
  return {
    sequence: m.sequence_number,
    consensusTimestamp: m.consensus_timestamp,
    topicId: m.topic_id,
    body: JSON.parse(new TextDecoder().decode(bytes)),
  }
}

// Test helper: builds a round from a raw fixture file, without Mirror Node.
export function inputOf(raw: RawFixture): VerifyInput {
  const commits = raw.commits.messages.map(decode)
  const rounds = raw.rounds.messages.map(decode)
  return buildVerifyInput(commits, rounds, (commits[0]!.body as { id: string }).id)
}

// Next passes dynamic segments percent-encoded, so the `:` in a race ID arrives as `%3A`.
export function roundParam(raw: string): string {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export type RoundDeps = {
  ghost: string
  getGhostTopics: typeof getGhostTopics
  fetchVerifyInput: typeof fetchVerifyInput
}

const liveDeps: RoundDeps = { ghost: env.ensName, getGhostTopics, fetchVerifyInput }

export async function loadRound(id: string, deps: RoundDeps = liveDeps): Promise<Round> {
  if (!GAME_ID.test(id)) throw new Error(`Not a round ID: ${id}`)
  const ghost = deps.ghost
  if (!ghost) throw new Error('No ENS name set; the round cannot be loaded.')
  const topics = await deps.getGhostTopics(ghost)
  const read = await deps.fetchVerifyInput({ id: id as GameId, ghost, topics })
  return { input: { ...read.input, swap: null }, unparsed: read.unparsed }
}
