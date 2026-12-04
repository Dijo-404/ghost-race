import {
  Client,
  PrecheckStatusError,
  Status,
  TopicMessageSubmitTransaction,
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

type HcsConfig = Pick<
  Config,
  'HEDERA_NETWORK' | 'OPERATOR_ACCOUNT_ID' | 'OPERATOR_PRIVATE_KEY' | 'TOPIC_ROUNDS' | 'TOPIC_LEDGER'
>

export type HcsOptions = {
  client?: Client
  sleep?: (ms: number) => Promise<void>
}

const BACKOFF_MS = [1000, 2000, 4000]

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function transient(err: unknown): boolean {
  if (!(err instanceof PrecheckStatusError)) return true
  return err.status === Status.Busy
}

function formatTimestamp(seconds: { toString(): string }, nanos: { toString(): string }): string {
  return `${seconds.toString()}.${nanos.toString().padStart(9, '0')}`
}

export function createHcsPublisher(config: HcsConfig, opts: HcsOptions = {}): HcsPublisher {
  const client = opts.client ?? Client.forName(config.HEDERA_NETWORK)
  if (!opts.client) client.setOperator(config.OPERATOR_ACCOUNT_ID, config.OPERATOR_PRIVATE_KEY)
  const sleep = opts.sleep ?? wait
  const topicIds: Record<HcsTopic, string> = { rounds: config.TOPIC_ROUNDS, ledger: config.TOPIC_LEDGER }

  return {
    async publish(topic, message) {
      const bytes = encodeMessage(message)
      if (bytes.byteLength > HCS_MAX_BYTES) throw new MessageTooLarge(bytes.byteLength)

      let response
      for (let attempt = 0; ; attempt++) {
        try {
          response = await new TopicMessageSubmitTransaction()
            .setTopicId(topicIds[topic])
            .setMessage(bytes)
            .execute(client)
          break
        } catch (err) {
          const delay = BACKOFF_MS[attempt]
          if (!transient(err) || delay === undefined) throw err
          await sleep(delay)
        }
      }

      const receipt = await response.getReceipt(client)
      const sequence = receipt.topicSequenceNumber?.toNumber()
      if (sequence === undefined) throw new Error('HCS receipt has no topic sequence number')

      try {
        const record = await new TransactionRecordQuery()
          .setTransactionId(response.transactionId)
          .execute(client)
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
