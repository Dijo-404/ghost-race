import { describe, expect, it, vi } from 'vitest'
import { TransactionReceiptNotFoundError } from 'viem'
import { buildSwapObservation } from './swap'

const GHOST = '0x1111111111111111111111111111111111111111'
const POOL = '0x2222222222222222222222222222222222222222'
const WETH = '0xfFf9976782d46CC05630D1f6eBAb18b2324d6B14'
const USDC = '0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238'
const TRANSFER = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const HASH = '0x' + 'ab'.repeat(32)

const pad = (addr: string) => '0x' + '0'.repeat(24) + addr.slice(2).toLowerCase()
const word = (n: bigint) => '0x' + n.toString(16).padStart(64, '0')
const log = (token: string, from: string, to: string, value: bigint) => ({
  address: token,
  topics: [TRANSFER, pad(from), pad(to)],
  data: word(value),
})

const RECEIPT = {
  status: 'success' as const,
  logs: [
    log(WETH, POOL, GHOST, 1_000_000_000_000_000_000n),
    log(USDC, GHOST, POOL, 5_000_000n),
  ],
}

function clientFor(receipt: unknown) {
  return { getTransactionReceipt: vi.fn(async () => receipt as never) }
}

describe('buildSwapObservation', () => {
  it('reads found, UP direction, USD size and a null slippage from a successful receipt', async () => {
    const client = clientFor(RECEIPT)
    const obs = await buildSwapObservation(HASH, GHOST, client)
    expect(obs).toEqual({ hash: HASH, found: true, direction: 'UP', sizeUsd: 5, slippageBps: null })
    expect(client.getTransactionReceipt).toHaveBeenCalledWith({ hash: HASH })
  })

  it('reads DOWN when the ghost wallet sends WETH', async () => {
    const receipt = {
      status: 'success',
      logs: [log(WETH, GHOST, POOL, 1n), log(USDC, POOL, GHOST, 2_500_000n)],
    }
    const obs = await buildSwapObservation(HASH, GHOST, clientFor(receipt))
    expect(obs.direction).toBe('DOWN')
    expect(obs.sizeUsd).toBe(2.5)
  })

  it('reports a reverted receipt as not found with no direction', async () => {
    const obs = await buildSwapObservation(HASH, GHOST, clientFor({ ...RECEIPT, status: 'reverted' }))
    expect(obs.found).toBe(false)
    expect(obs.direction).toBeNull()
    expect(obs.sizeUsd).toBeNull()
  })

  it('reports a missing receipt as not found', async () => {
    const client = {
      getTransactionReceipt: vi.fn(async () => {
        throw new TransactionReceiptNotFoundError({ hash: HASH as `0x${string}` })
      }),
    }
    const obs = await buildSwapObservation(HASH, GHOST, client)
    expect(obs).toEqual({ hash: HASH, found: false, direction: null, sizeUsd: null, slippageBps: null })
  })

  it('rethrows RPC failures instead of reporting not found', async () => {
    const client = {
      getTransactionReceipt: vi.fn(async () => {
        throw new Error('connection reset')
      }),
    }
    await expect(buildSwapObservation(HASH, GHOST, client)).rejects.toThrow('connection reset')
  })

  it('rejects a malformed hash before any RPC call', async () => {
    const client = clientFor(RECEIPT)
    await expect(buildSwapObservation('0x1234', GHOST, client)).rejects.toThrow(TypeError)
    expect(client.getTransactionReceipt).not.toHaveBeenCalled()
  })
})
