// Until the Mirror reader (#38) lands, round input comes from the protocol fixtures.
import { buildVerifyInput, type MirrorMessage } from '@ghost/protocol/mirror'
import type { VerifyInput } from '@ghost/protocol/verify'
import valid from '@ghost/protocol/fixtures/valid.json'
import fortuneValid from '@ghost/protocol/fixtures/fortune-valid.json'
import missingReveal from '@ghost/protocol/fixtures/missing-reveal.json'

type RawMessage = { consensus_timestamp: string; message: string; sequence_number: number; topic_id: string }
export type RawFixture = { commits: { messages: RawMessage[] }; rounds: { messages: RawMessage[] } }

const SHOWN: RawFixture[] = [valid, fortuneValid, missingReveal]

function decode(m: RawMessage): MirrorMessage {
  const bytes = Uint8Array.from(atob(m.message), (c) => c.charCodeAt(0))
  return {
    sequence: m.sequence_number,
    consensusTimestamp: m.consensus_timestamp,
    topicId: m.topic_id,
    body: JSON.parse(new TextDecoder().decode(bytes)),
  }
}

export function inputOf(raw: RawFixture): VerifyInput {
  const commits = raw.commits.messages.map(decode)
  const rounds = raw.rounds.messages.map(decode)
  return buildVerifyInput(commits, rounds, (commits[0]!.body as { id: string }).id)
}

export async function loadVerifyInput(id: string): Promise<VerifyInput> {
  const found = SHOWN.map(inputOf).find((input) => input.id === id)
  if (!found) throw new Error(`No round data for ${id} yet.`)
  return found
}
