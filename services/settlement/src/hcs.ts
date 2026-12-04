import {
  Client,
  MaxAttemptsOrTimeoutError,
  PrecheckStatusError,
  Status,
  TopicMessageSubmitTransaction,
  TransactionReceiptQuery,
  TransactionRecordQuery,
} from '@hashgraph/sdk'
import { HCS_MAX_BYTES } from '@ghost/protocol/constants'
import { encodeMessage } from '@ghost/protocol/messages'
import type { Message } from '@ghost/protocol/types'
import type { Config } from './config.js'

export type HcsTopic = 'rounds' | 'ledger'
export type HcsReceipt = { sequence: number; consensusTimestamp: string }

export interface HcsPublisher {
  publish(topic: HcsTopic, message: Message): Promise<HcsReceipt>
}

export class MessageTooLarge extends Error {
  constructor(bytes: number) {
    super(`HCS message is ${bytes} bytes, limit is ${HCS_MAX_BYTES}`)
    this.name = 'MessageTooLarge'
  }
}

export class HcsRecordError extends Error {
  readonly sequence: number

  constructor(sequence: number, cause: unknown) {
    super(`HCS record fetch failed after receipt for sequence ${sequence}`, { cause })
    this.name = 'HcsRecordError'
    this.sequence = sequence
  }
}

export class HcsReceiptError extends Error {
  readonly transactionId: string

  constructor(transactionId: string, cause: unknown) {
    super(`HCS receipt fetch failed for ${transactionId}; reconcile by transaction ID, do not resubmit`, { cause })
    this.name = 'HcsReceiptError'
    this.transactionId = transactionId
  }
}

type HcsConfig = Pick<
  Config,
  'HEDERA_NETWORK' | 'OPERATOR_ACCOUNT_ID' | 'OPERATOR_PRIVATE_KEY' | 'TOPIC_ROUNDS' | 'TOPIC_LEDGER'
>

export type HcsOptions = {
  client?: Client
  sleep?: (ms: number) => Promise<void>
}

const BACKOFF_MS = [1000, 2000, 4000]
const TOPIC_ID = /^\d+\.\d+\.\d+$/
const TRANSIENT_PRECHECK = [Status.Busy, Status.PlatformNotActive, Status.PlatformTransactionNotCreated]
const TRANSIENT_GRPC = ['UNAVAILABLE', 'DEADLINE_EXCEEDED']

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

// GrpcServiceError is not exported by the SDK, so match it by name.
function transient(err: unknown): boolean {
  if (err instanceof PrecheckStatusError) return TRANSIENT_PRECHECK.includes(err.status)
  if (err instanceof MaxAttemptsOrTimeoutError) return true
  return (
    err instanceof Error &&
    err.name === 'GrpcServiceError' &&
    TRANSIENT_GRPC.includes(String((err as { status?: unknown }).status))
  )
}

function formatTimestamp(seconds: { toString(): string }, nanos: { toString(): string }): string {
  return `${seconds.toString()}.${nanos.toString().padStart(9, '0')}`
}

export function createHcsPublisher(config: HcsConfig, opts: HcsOptions = {}): HcsPublisher {
  const topicIds: Record<HcsTopic, string> = { rounds: config.TOPIC_ROUNDS, ledger: config.TOPIC_LEDGER }
  for (const [topic, id] of Object.entries(topicIds)) {
    if (!TOPIC_ID.test(id)) throw new Error(`invalid ${topic} topic ID`)
  }
  const client = opts.client ?? Client.forName(config.HEDERA_NETWORK)
  if (!opts.client) client.setOperator(config.OPERATOR_ACCOUNT_ID, config.OPERATOR_PRIVATE_KEY)
  const sleep = opts.sleep ?? wait

  // Re-executes the same frozen, signed transaction, so a retry after a landed submit is rejected as duplicate.
  async function submit(tx: TopicMessageSubmitTransaction): Promise<void> {
    for (let attempt = 0; ; attempt++) {
      try {
        await tx.execute(client)
        return
      } catch (err) {
        if (err instanceof PrecheckStatusError && err.status === Status.DuplicateTransaction) return
        const delay = BACKOFF_MS[attempt]
        if (!transient(err) || delay === undefined) throw err
        await sleep(delay)
      }
    }
  }

  return {
    async publish(topic, message) {
      const size = new TextEncoder().encode(JSON.stringify(message)).byteLength
      if (size > HCS_MAX_BYTES) throw new MessageTooLarge(size)

      const tx = new TopicMessageSubmitTransaction()
        .setTopicId(topicIds[topic])
        .setMessage(encodeMessage(message))
        .freezeWith(client)
      const txId = tx.transactionId
      if (!txId) throw new Error('HCS transaction has no transaction ID after freeze')
      await submit(tx)

      let receipt
      try {
        receipt = await new TransactionReceiptQuery().setTransactionId(txId).execute(client)
      } catch (err) {
        throw new HcsReceiptError(txId.toString(), err)
      }
      const sequence = receipt.topicSequenceNumber?.toNumber()
      if (sequence === undefined) throw new Error('HCS receipt has no topic sequence number')

      try {
        const record = await new TransactionRecordQuery().setTransactionId(txId).execute(client)
        const { seconds, nanos } = record.consensusTimestamp
        return { sequence, consensusTimestamp: formatTimestamp(seconds, nanos) }
      } catch (err) {
        throw new HcsRecordError(sequence, err)
      }
    },
  }
}

export function createFakeHcs(opts: { clock?: () => number } = {}): HcsPublisher & {
  messages(topic: HcsTopic): Message[]
  failNext(n: number): void
} {
  const clock = opts.clock ?? Date.now
  const logs: Record<HcsTopic, Message[]> = { rounds: [], ledger: [] }
  let failures = 0

  return {
    async publish(topic, message) {
      if (failures > 0) {
        failures -= 1
        throw new Error('fake HCS submit failed')
      }
      logs[topic].push(message)
      const ms = clock()
      const seconds = Math.floor(ms / 1000)
      const nanos = Math.round((ms - seconds * 1000) * 1e6)
      return { sequence: logs[topic].length, consensusTimestamp: formatTimestamp(seconds, nanos) }
    },
    messages: (topic) => [...logs[topic]],
    failNext(n) {
      failures = n
    },
  }
}
