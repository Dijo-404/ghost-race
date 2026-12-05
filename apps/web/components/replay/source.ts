import { parseMessage } from '@ghost/protocol/messages'
import { fetchTopicMessages, type MirrorMessage } from '@ghost/protocol/mirror'
import type { GameId, HcsRef, QuoteMessage, ResultMessage } from '@ghost/protocol/types'
import type { ConsensusMessage, VerifyInput } from '@ghost/protocol/verify'
import type { Quote, Round } from '@/lib/api.types'
import { getGhostTopics } from '../../lib/ens'
import { env } from '../../lib/env'
import { mockRound } from '../../lib/mock'
import { fetchVerifyInput } from '../../lib/mirror'
import type { ReplayInput, ReplayQuote, ReplayResult } from './timeline'

const ONE_ETH = '1000000000000000000'
const RACE_ID = /^r-/

export async function loadReplay(id: string): Promise<ReplayInput> {
  if (env.useMock) {
    const round = mockRound(id)
    if (!round) throw new Error(`No mock round ${id}.`)
    return fromMockRound(round)
  }
  if (!RACE_ID.test(id)) throw new Error(`Not a round ID: ${id}`)
  const ghost = env.ensName
  if (!ghost) throw new Error('No ENS name set; the replay cannot be loaded.')
  const topics = await getGhostTopics(ghost)
  const [read, rounds] = await Promise.all([
    fetchVerifyInput({ id: id as GameId, ghost, topics }),
    fetchTopicMessages(env.mirrorUrl, topics.rounds),
  ])
  return fromVerify(read.input, picksOf(rounds, id))
}

export function picksOf(messages: MirrorMessage[], id: string): HcsRef[] {
  return messages.filter((m) => isPick(m, id)).map((m) => refOf(m.topicId, m.sequence, m.consensusTimestamp))
}

function isPick(m: MirrorMessage, id: string): boolean {
  const b = m.body as { type?: unknown; id?: unknown } | null
  return (
    m.bodyError === undefined &&
    b?.type === 'pick' &&
    b.id === id &&
    parseMessage(new TextEncoder().encode(JSON.stringify(m.body))).ok
  )
}

function refOf(topicId: string, sequence: number, consensusTimestamp: string): HcsRef {
  return { topicId, sequence, consensusTimestamp, url: `https://hashscan.io/testnet/topic/${topicId}?s=${sequence}` }
}

export function fromVerify(input: Omit<VerifyInput, 'swap'>, picks: HcsRef[]): ReplayInput {
  const quote = (phase: 'open' | 'close'): ReplayQuote | null => {
    const q = input.quotes.find((x) => x.message.phase === phase)
    return q ? quoteOf(q) : null
  }
  return {
    commit: input.commits[0]?.ref ?? null,
    openQuote: quote('open'),
    closeQuote: quote('close'),
    picks,
    reveal: input.reveal?.ref ?? null,
    result: input.result ? resultOf(input.result) : null,
  }
}

function quoteOf(q: ConsensusMessage<QuoteMessage>): ReplayQuote {
  return { amountIn: q.message.amountIn, amountOut: q.message.amountOut, ref: q.ref }
}

function resultOf(r: ConsensusMessage<ResultMessage>): ReplayResult {
  const m = r.message
  if (m.status === 'void') return { status: 'void', reason: m.reason, ref: r.ref }
  if (!('ghostDir' in m)) throw new Error('result is not a race result')
  return { status: 'ok', ghostDir: m.ghostDir, ref: r.ref }
}

export function fromMockRound(round: Round): ReplayInput {
  const quote = (q: Quote | null): ReplayQuote | null =>
    q && { amountIn: ONE_ETH, amountOut: toAmountOut(q.price), ref: q.ref }
  const result = round.result
  return {
    commit: round.commit,
    openQuote: quote(round.openQuote),
    closeQuote: quote(round.closeQuote),
    picks: round.picks.flatMap((p) => (p.ref ? [p.ref] : [])),
    reveal: round.reveal?.ref ?? null,
    result: result && (result.status === 'ok'
      ? { status: 'ok', ghostDir: result.ghostDir, ref: result.ref }
      : { status: 'void', reason: result.reason, ref: result.ref }),
  }
}

// Mock prices are decimal strings with at most six places, so the USDC amount is exact.
export function toAmountOut(price: string): string {
  const [int = '', frac = ''] = price.split('.')
  if (!/^\d+$/.test(int) || !/^\d{0,6}$/.test(frac)) throw new Error(`mock price is not a decimal of at most six places: ${price}`)
  return BigInt(int + frac.padEnd(6, '0')).toString()
}
