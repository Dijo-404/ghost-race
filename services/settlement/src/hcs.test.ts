import { beforeEach, describe, expect, it, vi } from 'vitest'
import { MaxAttemptsOrTimeoutError, PrecheckStatusError } from '@hashgraph/sdk'
import type { Message } from '@ghost/protocol/types'
import { loadConfig } from './config.js'
import { createFakeHcs, createHcsPublisher, HcsReceiptError, HcsRecordError, MessageTooLarge } from './hcs.js'

const smoke = Boolean(process.env.HCS_SMOKE)

const sdk = vi.hoisted(() => ({
  freeze: vi.fn(),
  submit: vi.fn(),
  receiptExecute: vi.fn(),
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
  class MaxAttemptsOrTimeoutError extends Error {}
  class TopicMessageSubmitTransaction {
    transactionId = '0.0.2@1764929110.000000000'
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
    freezeWith() {
      sdk.freeze()
      return this
    }
    execute() {
      return sdk.submit(this.topic, this.message)
    }
  }
  class TransactionReceiptQuery {
    private id = ''
    setTransactionId(id: { toString(): string }) {
      this.id = id.toString()
      return this
    }
    execute() {
      return sdk.receiptExecute(this.id)
    }
  }
  class TransactionRecordQuery {
    private id = ''
    setTransactionId(id: { toString(): string }) {
      this.id = id.toString()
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
    MaxAttemptsOrTimeoutError,
    PrecheckStatusError,
    Status: {
      Busy: 'BUSY',
      DuplicateTransaction: 'DUPLICATE_TRANSACTION',
      InvalidTopicId: 'INVALID_TOPIC_ID',
      PlatformNotActive: 'PLATFORM_NOT_ACTIVE',
      PlatformTransactionNotCreated: 'PLATFORM_TRANSACTION_NOT_CREATED',
    },
    TopicMessageSubmitTransaction,
    TransactionReceiptQuery,
    TransactionRecordQuery,
  }
})

const config = loadConfig({
  HEDERA_NETWORK: 'testnet',
  OPERATOR_ACCOUNT_ID: '0.0.2',
  OPERATOR_PRIVATE_KEY: 'key',
  TOPIC_ROUNDS: '0.0.10',
  TOPIC_LEDGER: '0.0.11',
})

const small: Message = { v: 1, type: 'result', id: 'r-2026-12-05T10:15Z', status: 'void', reason: 'quote_unavailable' }
const ledger: Message = { v: 1, type: 'ledger', kind: 'cost', source: 'hcs', amount: '1', unit: 'tinybar', payee: 'x' }
const txId = '0.0.2@1764929110.000000000'

const receipt = { topicSequenceNumber: { toNumber: () => 7 } }
const record = { consensusTimestamp: { seconds: 1764929110, nanos: 42 } }

const precheck = (status: string) => new (PrecheckStatusError as unknown as new (status: string) => Error)(status)
const timeout = () => new (MaxAttemptsOrTimeoutError as unknown as new (msg: string) => Error)('timed out')
const grpc = (status: string) => Object.assign(new Error(`gRPC service failed with: ${status}`), { name: 'GrpcServiceError', status })

function publisher(sleep = vi.fn<(ms: number) => Promise<void>>(() => Promise.resolve())) {
  return { sleep, hcs: createHcsPublisher(config, { sleep }) }
}

describe.skipIf(smoke)('createHcsPublisher publish', () => {
  beforeEach(() => {
    sdk.freeze.mockReset()
    sdk.submit.mockReset().mockResolvedValue({})
    sdk.receiptExecute.mockReset().mockResolvedValue(receipt)
    sdk.recordExecute.mockReset().mockResolvedValue(record)
    sdk.setOperator.mockReset()
  })

  it('rejects a message over 1024 bytes before any submit', async () => {
    const { hcs } = publisher()
    const big = { ...ledger, payee: 'x'.repeat(1100) } as Message
    await expect(hcs.publish('ledger', big)).rejects.toBeInstanceOf(MessageTooLarge)
    expect(sdk.submit).not.toHaveBeenCalled()
  })

  it('accepts a message of exactly 1024 bytes', async () => {
    const { hcs } = publisher()
    const sized = (payee: string) => ({ ...ledger, payee }) as Message
    const base = new TextEncoder().encode(JSON.stringify(sized('x'))).byteLength
    const edge = sized('x'.repeat(1024 - base + 1))
    expect(new TextEncoder().encode(JSON.stringify(edge)).byteLength).toBe(1024)
    await expect(hcs.publish('ledger', edge)).resolves.toMatchObject({ sequence: 7 })
    expect(sdk.submit).toHaveBeenCalledTimes(1)
  })

  it('rejects an invalid message with the validation error, not MessageTooLarge', async () => {
    const { hcs } = publisher()
    const error = await hcs.publish('ledger', { ...ledger, amount: 'abc' } as Message).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(Error)
    expect(error).not.toBeInstanceOf(MessageTooLarge)
    expect(sdk.submit).not.toHaveBeenCalled()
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

  it('fails a local error after one attempt without retrying', async () => {
    sdk.submit.mockRejectedValue(new Error('socket reset'))
    const { hcs, sleep } = publisher()
    await expect(hcs.publish('ledger', small)).rejects.toThrow('socket reset')
    expect(sdk.submit).toHaveBeenCalledTimes(1)
    expect(sleep).not.toHaveBeenCalled()
  })

  it('retries timeouts and gRPC UNAVAILABLE with 1, 2, 4 s backoff and gives up after 4 attempts', async () => {
    sdk.submit.mockRejectedValue(timeout())
    const { hcs, sleep } = publisher()
    await expect(hcs.publish('ledger', small)).rejects.toThrow(/./)
    expect(sdk.submit).toHaveBeenCalledTimes(4)
    expect(sleep.mock.calls.map((call) => call[0])).toEqual([1000, 2000, 4000])
  })

  it('retries gRPC UNAVAILABLE as transient', async () => {
    sdk.submit.mockRejectedValueOnce(grpc('UNAVAILABLE'))
    const { hcs, sleep } = publisher()
    await expect(hcs.publish('rounds', small)).resolves.toMatchObject({ sequence: 7 })
    expect(sleep).toHaveBeenCalledWith(1000)
  })

  it('freezes once and re-executes the same transaction after a timeout', async () => {
    sdk.submit.mockRejectedValueOnce(timeout()).mockRejectedValueOnce(precheck('DUPLICATE_TRANSACTION'))
    const { hcs } = publisher()
    const result = await hcs.publish('rounds', small)
    expect(sdk.freeze).toHaveBeenCalledTimes(1)
    expect(sdk.submit).toHaveBeenCalledTimes(2)
    expect(sdk.submit.mock.calls[0]).toEqual(sdk.submit.mock.calls[1])
    expect(sdk.receiptExecute).toHaveBeenCalledWith(txId)
    expect(result).toEqual({ sequence: 7, consensusTimestamp: '1764929110.000000042' })
  })

  it('submits to the topic that matches the requested topic', async () => {
    const { hcs } = publisher()
    await hcs.publish('ledger', small)
    expect(sdk.submit).toHaveBeenCalledWith('0.0.11', expect.any(Uint8Array))
  })

  it('throws HcsReceiptError with the transaction ID and never resubmits when the receipt fails', async () => {
    sdk.receiptExecute.mockRejectedValue(new Error('receipt unavailable'))
    const { hcs } = publisher()
    const error = await hcs.publish('rounds', small).catch((err: unknown) => err)
    expect(error).toBeInstanceOf(HcsReceiptError)
    expect((error as HcsReceiptError).transactionId).toBe(txId)
    expect(sdk.submit).toHaveBeenCalledTimes(1)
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

  it('rejects an empty topic ID at construction without any submit', () => {
    const bad = { ...config, TOPIC_ROUNDS: '' }
    expect(() => createHcsPublisher(bad, { sleep: vi.fn() })).toThrow('invalid rounds topic ID')
    expect(sdk.submit).not.toHaveBeenCalled()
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

describe.skipIf(!smoke)('testnet smoke', () => {
  it('submits one message to the rounds topic and returns a sequence above 0', async () => {
    const hcs = createHcsPublisher(loadConfig(process.env))
    const receipt = await hcs.publish('rounds', { ...small, id: 'r-2000-01-01T00:00Z' })
    expect(receipt.sequence).toBeGreaterThan(0)
  }, 60_000)
})
