import { beforeEach, describe, expect, it, vi } from 'vitest'
import { PrecheckStatusError } from '@hashgraph/sdk'
import type { Message } from '@ghost/protocol/types'
import { loadConfig } from './config.js'
import { createFakeHcs, createHcsPublisher, HcsRecordError, MessageTooLarge } from './hcs.js'

const sdk = vi.hoisted(() => ({
  submit: vi.fn(),
  recordExecute: vi.fn(),
  setOperator: vi.fn(),
}))

vi.mock('@hashgraph/sdk', async (importOriginal) => {
  if (process.env.HCS_SMOKE) return importOriginal()
  class PrecheckStatusError extends Error {
    constructor(readonly status: string) {
      super(`precheck ${status}`)
    }
  }
  class TopicMessageSubmitTransaction {
    private topic = ''
    private message: unknown
    setTopicId(topic: string) {
      this.topic = topic
      return this
    }
    setMessage(message: unknown) {
      this.message = message
      return this
    }
    execute() {
      return sdk.submit(this.topic, this.message)
    }
  }
  class TransactionRecordQuery {
    private id = ''
    setTransactionId(id: string) {
      this.id = id
      return this
    }
    execute() {
      return sdk.recordExecute(this.id)
    }
  }
  class Client {
    static forName() {
      return new Client()
    }
    setOperator(...args: unknown[]) {
      sdk.setOperator(...args)
    }
  }
  return {
    Client,
    PrecheckStatusError,
    Status: { Busy: 'BUSY', InvalidTopicId: 'INVALID_TOPIC_ID' },
    TopicMessageSubmitTransaction,
    TransactionRecordQuery,
  }
})

vi.mock('@ghost/protocol/messages', async (importOriginal) => {
  if (process.env.HCS_SMOKE) return importOriginal()
  return { encodeMessage: (message: unknown) => new TextEncoder().encode(JSON.stringify(message)) }
})

const config = loadConfig({
  HEDERA_NETWORK: 'testnet',
  OPERATOR_ACCOUNT_ID: '0.0.2',
  OPERATOR_PRIVATE_KEY: 'key',
  TOPIC_ROUNDS: '0.0.10',
  TOPIC_LEDGER: '0.0.11',
})

const small: Message = { v: 1, type: 'result', id: 'r-2026-12-05T10:15Z', status: 'void', reason: 'quote_unavailable' }

const receipt = { topicSequenceNumber: { toNumber: () => 7 } }
const response = { transactionId: '0.0.2@1764929110.000000000', getReceipt: async () => receipt }
const record = { consensusTimestamp: { seconds: 1764929110, nanos: 42 } }

const precheck = (status: string) =>
  new (PrecheckStatusError as unknown as new (status: string) => Error)(status)

function publisher(sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve())) {
  return { sleep, hcs: createHcsPublisher(config, { sleep }) }
}

beforeEach(() => {
  sdk.submit.mockReset().mockResolvedValue(response)
  sdk.recordExecute.mockReset().mockResolvedValue(record)
  sdk.setOperator.mockReset()
})

describe('createHcsPublisher publish', () => {
  it('rejects a message over 1024 bytes before any submit', async () => {
    const { hcs } = publisher()
    const big: Message = { ...small, reason: 'x'.repeat(1025) } as Message
    await expect(hcs.publish('rounds', big)).rejects.toBeInstanceOf(MessageTooLarge)
    expect(sdk.submit).not.toHaveBeenCalled()
  })

  it('accepts a message of exactly 1024 bytes', async () => {
    const { hcs } = publisher()
    const padding = 1024 - new TextEncoder().encode(JSON.stringify({ ...small, reason: '' })).byteLength
    const edge = { ...small, reason: 'x'.repeat(padding) } as Message
    expect(new TextEncoder().encode(JSON.stringify(edge)).byteLength).toBe(1024)
    await expect(hcs.publish('rounds', edge)).resolves.toMatchObject({ sequence: 7 })
  })

  it('retries a BUSY submit once with 1 s backoff and then resolves', async () => {
    sdk.submit.mockRejectedValueOnce(precheck('BUSY'))
    const { hcs, sleep } = publisher()
    const result = await hcs.publish('rounds', small)
    expect(sdk.submit).toHaveBeenCalledTimes(2)
    expect(sleep).toHaveBeenCalledTimes(1)
    expect(sleep).toHaveBeenCalledWith(1000)
    expect(result).toEqual({ sequence: 7, consensusTimestamp: '1764929110.000000042' })
  })

  it('fails a permanent precheck error after one attempt', async () => {
    sdk.submit.mockRejectedValue(precheck('INVALID_TOPIC_ID'))
    const { hcs, sleep } = publisher()
    await expect(hcs.publish('rounds', small)).rejects.toThrow('precheck INVALID_TOPIC_ID')
    expect(sdk.submit).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('retries network errors with 1, 2, 4 s backoff and gives up after 4 attempts', async () => {
    sdk.submit.mockRejectedValue(new Error('socket reset'))
    const { hcs, sleep } = publisher()
    await expect(hcs.publish('ledger', small)).rejects.toThrow('socket reset')
    expect(sdk.submit).toHaveBeenCalledTimes(4)
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000, 2000, 4000])
  })

  it('submits to the topic that matches the requested topic', async () => {
    const { hcs } = publisher()
    await hcs.publish('ledger', small)
    expect(sdk.submit).toHaveBeenCalledWith('0.0.11', expect.any(Uint8Array))
  })

  it('throws HcsRecordError with the receipt sequence and never resubmits', async () => {
    sdk.recordExecute.mockRejectedValue(new Error('record unavailable'))
    const { hcs } = publisher()
    const error = await hcs.publish('rounds', small).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(HcsRecordError)
    expect((error as HcsRecordError).sequence).toBe(7)
    expect(sdk.submit).toHaveBeenCalledTimes(1)
  })

  it('sets the operator from config', () => {
    publisher()
    expect(sdk.setOperator).toHaveBeenCalledWith('0.0.2', 'key')
  })
})

describe('createFakeHcs', () => {
  it('counts sequences per topic from 1', async () => {
    const fake = createFakeHcs({ clock: () => 1764929110042 })
    expect((await fake.publish('rounds', small)).sequence).toBe(1)
    expect((await fake.publish('rounds', small)).sequence).toBe(2)
    expect((await fake.publish('rounds', small)).sequence).toBe(3)
    expect((await fake.publish('ledger', small)).sequence).toBe(1)
    expect(fake.messages('rounds')).toHaveLength(3)
    expect(fake.messages('ledger')).toHaveLength(1)
  })

  it('takes the consensus timestamp from the injected clock', async () => {
    const fake = createFakeHcs({ clock: () => 1764929110042 })
    expect(await fake.publish('rounds', small)).toEqual({ sequence: 1, consensusTimestamp: '1764929110.042000000' })
  })

  it('fails the next n publishes without consuming a sequence', async () => {
    const fake = createFakeHcs()
    fake.failNext(2)
    await expect(fake.publish('rounds', small)).rejects.toThrow()
    await expect(fake.publish('rounds', small)).rejects.toThrow()
    expect((await fake.publish('rounds', small)).sequence).toBe(1)
  })
})

describe.skipIf(!process.env.HCS_SMOKE)('testnet smoke', () => {
  it('submits one message to the rounds topic and returns a sequence above 0', async () => {
    const hcs = createHcsPublisher(loadConfig(process.env))
    const receipt = await hcs.publish('rounds', { ...small, id: 'r-2000-01-01T00:00Z' })
    expect(receipt.sequence).toBeGreaterThan(0)
  }, 60_000)
})
