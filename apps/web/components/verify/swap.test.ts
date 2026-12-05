import { describe, expect, it, vi } from 'vitest'
import { TransactionReceiptNotFoundError } from 'viem'
import { buildSwapObservation, readSwap, swapLookup } from './swap'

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
  it('reads found, UP direction and USD size from a successful receipt', async () => {
    const client = clientFor(RECEIPT)
    const obs = await buildSwapObservation(HASH, GHOST, client)
    expect(obs).toEqual({ hash: HASH, found: true, direction: 'UP', sizeUsd: 5 })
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

  it('reports the USDC actually received on a DOWN swap, not the planned size', async () => {
    const receipt = {
      status: 'success',
      logs: [log(WETH, GHOST, POOL, 1n), log(USDC, POOL, GHOST, 2_497_317n)],
    }
    const obs = await buildSwapObservation(HASH, GHOST, clientFor(receipt))
    expect(obs).toEqual({ hash: HASH, found: true, direction: 'DOWN', sizeUsd: 2.497317 })
  })

  it('measures the UP size from the USDC the ghost spent, not USDC sent to it', async () => {
    const receipt = {
      status: 'success',
      logs: [log(WETH, POOL, GHOST, 1n), log(USDC, POOL, GHOST, 7_000_000n), log(USDC, GHOST, POOL, 5_000_000n)],
    }
    const obs = await buildSwapObservation(HASH, GHOST, clientFor(receipt))
    expect(obs).toEqual({ hash: HASH, found: true, direction: 'UP', sizeUsd: 5 })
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
    expect(obs).toEqual({ hash: HASH, found: false, direction: null, sizeUsd: null })
  })

  it('marks only a missing receipt as not mined, so only it is read again', async () => {
    const missing = {
      getTransactionReceipt: vi.fn(async () => {
        throw new TransactionReceiptNotFoundError({ hash: HASH as `0x${string}` })
      }),
    }
    expect((await readSwap(HASH, GHOST, missing)).mined).toBe(false)
    expect((await readSwap(HASH, GHOST, clientFor({ ...RECEIPT, status: 'reverted' }))).mined).toBe(true)
    expect((await readSwap(HASH, GHOST, clientFor(RECEIPT))).mined).toBe(true)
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

describe('ghost wallet argument', () => {
  it('rejects an ENS name in place of the wallet address before any RPC call', async () => {
    const client = clientFor(RECEIPT)
    await expect(buildSwapObservation(HASH, 'moth.example.eth', client)).rejects.toThrow(TypeError)
    expect(client.getTransactionReceipt).not.toHaveBeenCalled()
  })
})

describe('swapLookup', () => {
  const RPC = 'https://rpc.example'

  it('gives rpc_missing and no lookup when no RPC is set', async () => {
    const resolve = vi.fn(async () => GHOST)
    expect(await swapLookup('moth.example.eth', { rpcUrl: '', resolve })).toEqual({
      swapOf: null,
      missing: 'rpc_missing',
    })
    expect(resolve).not.toHaveBeenCalled()
  })

  it('gives address_missing when the ENS name has no address', async () => {
    const lookup = await swapLookup('moth.example.eth', { rpcUrl: RPC, resolve: async () => null })
    expect(lookup).toEqual({ swapOf: null, missing: 'address_missing' })
  })

  it('gives rpc_error when the ENS lookup fails', async () => {
    const lookup = await swapLookup('moth.example.eth', {
      rpcUrl: RPC,
      resolve: async () => {
        throw new Error('timeout')
      },
    })
    expect(lookup).toEqual({ swapOf: null, missing: 'rpc_error' })
  })

  it('passes the resolved hex address, not the name, to the observation', async () => {
    const client = clientFor(RECEIPT)
    const lookup = await swapLookup('moth.example.eth', { rpcUrl: RPC, resolve: async () => GHOST, client })
    const read = await lookup.swapOf!(HASH)
    expect(read.observation).toMatchObject({ found: true, direction: 'UP', sizeUsd: 5 })
    expect(client.getTransactionReceipt).toHaveBeenCalledWith({ hash: HASH })
  })

  it('reads each receipt once across repeated checks of the same hash', async () => {
    const client = clientFor(RECEIPT)
    const lookup = await swapLookup('moth.example.eth', { rpcUrl: RPC, resolve: async () => GHOST, client })
    await lookup.swapOf!(HASH)
    await lookup.swapOf!(HASH)
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(1)
  })

  it('asks the RPC again for a receipt that is not mined yet, so a later check sees the swap', async () => {
    const client = {
      getTransactionReceipt: vi.fn(async () => {
        throw new TransactionReceiptNotFoundError({ hash: HASH as `0x${string}` })
      }),
    }
    const lookup = await swapLookup('moth.example.eth', { rpcUrl: RPC, resolve: async () => GHOST, client })
    await expect(lookup.swapOf!(HASH)).resolves.toMatchObject({ mined: false })
    await expect(lookup.swapOf!(HASH)).resolves.toMatchObject({ mined: false })
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(2)
  })

  it('keeps a reverted receipt that is already mined, so a repeat check does not read the RPC again', async () => {
    const client = clientFor({ ...RECEIPT, status: 'reverted' })
    const lookup = await swapLookup('moth.example.eth', { rpcUrl: RPC, resolve: async () => GHOST, client })
    await expect(lookup.swapOf!(HASH)).resolves.toMatchObject({ mined: true, observation: { found: false } })
    await expect(lookup.swapOf!(HASH)).resolves.toMatchObject({ mined: true, observation: { found: false } })
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(1)
  })

  it('does not remember a failed receipt read, so a retry asks the RPC again', async () => {
    const client = clientFor(RECEIPT)
    client.getTransactionReceipt.mockRejectedValueOnce(new Error('timeout'))
    const lookup = await swapLookup('moth.example.eth', { rpcUrl: RPC, resolve: async () => GHOST, client })
    await expect(lookup.swapOf!(HASH)).rejects.toThrow('timeout')
    await expect(lookup.swapOf!(HASH)).resolves.toMatchObject({ observation: { found: true } })
    expect(client.getTransactionReceipt).toHaveBeenCalledTimes(2)
  })
})
