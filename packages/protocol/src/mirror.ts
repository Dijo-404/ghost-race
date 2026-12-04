import type { VerifyInput } from './verify.js'

export interface MirrorMessage {
  sequence: number
  consensusTimestamp: string
  topicId: string
  body: unknown
}

export function toMirrorTxId(txId: string): string {
  throw new Error('not implemented')
}

export function fetchTopicMessages(
  mirrorUrl: string,
  topicId: string,
  opts?: { afterSequence?: number; limit?: number; fetch?: typeof fetch },
): Promise<MirrorMessage[]> {
  throw new Error('not implemented')
}

export function fetchMessageBySequence(
  mirrorUrl: string,
  topicId: string,
  sequence: number,
  opts?: { fetch?: typeof fetch },
): Promise<MirrorMessage | null> {
  throw new Error('not implemented')
}

export interface MirrorTransaction {
  transactionId: string
  consensusTimestamp: string
  result: string
  transfers: { account: string; amount: string }[]
}

export function fetchTransaction(
  mirrorUrl: string,
  txId: string,
  opts?: { fetch?: typeof fetch },
): Promise<MirrorTransaction | null> {
  throw new Error('not implemented')
}

export function buildVerifyInput(
  commits: MirrorMessage[],
  rounds: MirrorMessage[],
  id: string,
): VerifyInput {
  throw new Error('not implemented')
}
