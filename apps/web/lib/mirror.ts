// Mirror Node REST reader: https://testnet.mirrornode.hedera.com/api/v1 (base URL from lib/env.ts).

export type MirrorMessage = {
  consensus_timestamp: string
  sequence_number: number
  topic_id: string
  message: string
  running_hash: string
  payer_account_id: string
}

export type MirrorTransaction = {
  transaction_id: string
  consensus_timestamp: string
  name: string
  result: string
}

export async function getTopicMessages(
  _topicId: string,
  _options?: { sequenceFrom?: number; limit?: number },
): Promise<MirrorMessage[]> {
  throw new Error('not implemented')
}

export async function getTransaction(_transactionId: string): Promise<MirrorTransaction | null> {
  throw new Error('not implemented')
}
