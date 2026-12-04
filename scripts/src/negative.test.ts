import { afterEach, describe, expect, it } from 'vitest'
import {
  custom,
  encodeErrorResult,
  encodeFunctionData,
  encodeFunctionResult,
  HttpRequestError,
  RawContractError,
  type Hex,
} from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { namehash } from 'viem/ens'
import { resolverAbi } from './ens.js'
import { need } from './env.js'
import { SET_ADDR_GAS, SET_TEXT_GAS, UNAUTHORISED_ABI, runNegative, viemChain, type Chain } from './negative.js'

const KEY = `0x${'01'.repeat(32)}` as Hex
const NAME = 'moth.ghostrace.eth'
const TEXT_HASH = `0x${'aa'.repeat(32)}` as Hex
const REVERT_HASH = `0x${'bb'.repeat(32)}` as Hex
const PAYOUT = '0x000000000000000000000000000000000000dEaD'
const UNAUTHORISED = encodeErrorResult({
  abi: UNAUTHORISED_ABI,
  errorName: 'EACUnauthorizedAccess',
  args: [namehash(NAME), privateKeyToAccount(KEY).address],
})
const UNKNOWN_SELECTOR = '0x4b8c4e9a' as Hex

type Opts = {
  textStatus?: 'success' | 'reverted'
  simulationSucceeds?: boolean
  callError?: unknown
  broadcastStatus?: 'success' | 'reverted'
}

function fakeChain(opts: Opts = {}) {
  const {
    textStatus = 'success',
    simulationSucceeds = false,
    callError = new RawContractError({ data: UNAUTHORISED }),
    broadcastStatus = 'reverted',
  } = opts
  const methods: string[] = []
  const sent: { data: Hex; gas: bigint }[] = []
  const chain: Chain = {
    readContract: async () => {
      methods.push('readContract')
      return 'old-value'
    },
    call: async () => {
      methods.push('call')
      if (!simulationSucceeds) throw callError
    },
    sendTransaction: async ({ data, gas }) => {
      methods.push('sendTransaction')
      sent.push({ data, gas })
      return sent.length === 1 ? TEXT_HASH : REVERT_HASH
    },
    waitForTransactionReceipt: async ({ hash }) => {
      methods.push('waitForTransactionReceipt')
      const status = hash === TEXT_HASH ? textStatus : broadcastStatus
      return { status, blockNumber: 4242n }
    },
  }
  return { chain, methods, sent }
}

const SET_ADDR = encodeFunctionData({
  abi: resolverAbi,
  functionName: 'setAddr',
  args: [namehash(NAME), PAYOUT],
})

function deps(chain: Chain, lines: string[]) {
  return {
    hotKey: () => KEY,
    ensName: () => NAME,
    chain: () => chain,
    log: (line: string) => lines.push(line),
  }
}

// Answers the RPC methods viem uses for a legacy-free Sepolia send, and records every method name.
function rpcFake(opts: { callError?: unknown; broadcastStatus?: 'success' | 'reverted' } = {}) {
  const { callError = { code: 3, message: 'execution reverted', data: UNAUTHORISED }, broadcastStatus = 'reverted' } = opts
  const methods: string[] = []
  let sends = 0
  const request = async ({ method, params }: { method: string; params?: readonly unknown[] }) => {
    methods.push(method)
    switch (method) {
      case 'eth_chainId':
        return '0xaa36a7'
      case 'eth_getTransactionCount':
        return '0x0'
      case 'eth_maxPriorityFeePerGas':
        return '0x1'
      case 'eth_getBlockByNumber':
        return { number: '0x1', baseFeePerGas: '0x3b9aca00', timestamp: '0x1', gasLimit: '0x1c9c380', transactions: [] }
      case 'eth_call': {
        const data = (params?.[0] as { data: Hex }).data
        if (data.startsWith(encodeFunctionData({ abi: resolverAbi, functionName: 'setAddr', args: [namehash(NAME), PAYOUT] }).slice(0, 10))) {
          throw callError
        }
        return encodeFunctionResult({ abi: resolverAbi, functionName: 'text', result: 'old-value' })
      }
      case 'eth_sendRawTransaction':
        sends += 1
        return sends === 1 ? TEXT_HASH : REVERT_HASH
      case 'eth_getTransactionReceipt': {
        const hash = (params?.[0] as string) ?? ''
        const ok = hash === TEXT_HASH ? 'success' : broadcastStatus
        return {
          transactionHash: hash,
          blockHash: `0x${'cc'.repeat(32)}`,
          blockNumber: '0x1092',
          contractAddress: null,
          cumulativeGasUsed: '0x5208',
          effectiveGasPrice: '0x1',
          from: '0x0000000000000000000000000000000000000001',
          gasUsed: '0x5208',
          logs: [],
          logsBloom: `0x${'00'.repeat(256)}`,
          status: ok === 'success' ? '0x1' : '0x0',
          to: '0x0000000000000000000000000000000000000002',
          transactionIndex: '0x0',
          type: '0x2',
        }
      }
      default:
        throw new Error(`unexpected RPC method ${method}`)
    }
  }
  return { request, methods }
}

describe('negative script', () => {
  const savedKey = process.env.ENS_HOT_KEY

  afterEach(() => {
    if (savedKey === undefined) delete process.env.ENS_HOT_KEY
    else process.env.ENS_HOT_KEY = savedKey
  })

  it('prints the reverted setAddr hash and README block when setText succeeds and setAddr reverts', async () => {
    const { chain, sent } = fakeChain()
    const lines: string[] = []
    await runNegative(deps(chain, lines))
    expect(sent).toHaveLength(2)
    expect(lines).toContain(`setAddr tx (reverted): ${REVERT_HASH}`)
    expect(lines).toContain(`https://sepolia.etherscan.io/tx/${REVERT_HASH}`)
    expect(lines).toContain(`setText ghostrace.record tx: ${TEXT_HASH}`)
    expect(lines).toContain('block: 4242')
    expect(lines).toContain(`revert data: ${UNAUTHORISED}`)
    expect(lines).toContain('revert error: EACUnauthorizedAccess')
    expect(lines.some((l) => l.startsWith('revert reason: '))).toBe(true)
    expect(lines).toContain(`  Failed setAddr (ghost hot key, reverted): ${REVERT_HASH}`)
  })

  it('fails and broadcasts no setAddr when the revert data is an unknown selector', async () => {
    const { chain, sent } = fakeChain({ callError: new RawContractError({ data: UNKNOWN_SELECTOR }) })
    await expect(runNegative(deps(chain, []))).rejects.toThrow(`setAddr simulation reverted with ${UNKNOWN_SELECTOR}`)
    expect(sent).toHaveLength(1)
  })

  it('fails and broadcasts no setAddr when the revert carries no data', async () => {
    const { chain, sent } = fakeChain({ callError: new RawContractError({}) })
    await expect(runNegative(deps(chain, []))).rejects.toThrow(/without revert data/)
    expect(sent).toHaveLength(1)
  })

  it('fails and broadcasts no setAddr for a revert with an Error(string) payload', async () => {
    const errorString = encodeErrorResult({ abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }], errorName: 'Error', args: ['not authorised'] })
    const { chain, sent } = fakeChain({ callError: new RawContractError({ data: errorString }) })
    await expect(runNegative(deps(chain, []))).rejects.toThrow(/not the expected EACUnauthorizedAccess error/)
    expect(sent).toHaveLength(1)
  })

  it('fails on a RPC revert whose data is an unknown selector, with no broadcast', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNKNOWN_SELECTOR } })
    await expect(
      runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => viemChain(custom(rpc), KEY), log: () => {} }),
    ).rejects.toThrow(/not the expected EACUnauthorizedAccess error/)
    expect(rpc.methods.filter((m) => m === 'eth_sendRawTransaction')).toHaveLength(1)
  })

  it('stops before any setAddr call when the setText receipt is reverted', async () => {
    const { chain, methods, sent } = fakeChain({ textStatus: 'reverted' })
    await expect(runNegative(deps(chain, []))).rejects.toThrow(/setText ghostrace\.record receipt is reverted/)
    expect(sent).toHaveLength(1)
    expect(sent[0]?.data).not.toBe(SET_ADDR)
    expect(methods.filter((m) => m === 'call')).toHaveLength(0)
  })

  it('fails with the scope message and broadcasts no setAddr when the simulation succeeds', async () => {
    const { chain, sent } = fakeChain({ simulationSucceeds: true })
    await expect(runNegative(deps(chain, []))).rejects.toThrow('payout address changed: scope not enforced')
    expect(sent).toHaveLength(1)
  })

  it('broadcasts nothing and rethrows when the simulation fails for a non-revert reason', async () => {
    const httpError = new HttpRequestError({ url: 'https://rpc.test', status: 503, body: {}, details: 'Service Unavailable' })
    const { chain, sent } = fakeChain({ callError: httpError })
    await expect(runNegative(deps(chain, []))).rejects.toBe(httpError)
    expect(sent).toHaveLength(1)
  })

  it('fails when the setAddr broadcast does not end reverted', async () => {
    const { chain } = fakeChain({ broadcastStatus: 'success' })
    await expect(runNegative(deps(chain, []))).rejects.toThrow(/expected reverted/)
  })

  it('broadcasts both transactions with fixed gas limits', async () => {
    const { chain, methods, sent } = fakeChain()
    await runNegative(deps(chain, []))
    expect(sent[0]?.gas).toBe(SET_TEXT_GAS)
    expect(sent[1]).toEqual({ data: SET_ADDR, gas: SET_ADDR_GAS })
    expect(methods).not.toContain('estimateGas')
  })

  it('signs and sends through eth_sendRawTransaction, never eth_sendTransaction, and never estimates gas', async () => {
    const rpc = rpcFake()
    const lines: string[] = []
    await runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => viemChain(custom(rpc), KEY), log: (line) => lines.push(line) })
    expect(rpc.methods.filter((m) => m === 'eth_sendRawTransaction')).toHaveLength(2)
    expect(rpc.methods).not.toContain('eth_sendTransaction')
    expect(rpc.methods).not.toContain('wallet_sendTransaction')
    expect(rpc.methods).not.toContain('eth_estimateGas')
    expect(lines).toContain(`setAddr tx (reverted): ${REVERT_HASH}`)
  })

  it('exits with no broadcast when the RPC simulation fails with a non-revert error', async () => {
    const rpc = rpcFake({ callError: new Error('429 Too Many Requests') })
    await expect(
      runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => viemChain(custom(rpc), KEY), log: () => {} }),
    ).rejects.toThrow('429 Too Many Requests')
    expect(rpc.methods.filter((m) => m === 'eth_sendRawTransaction')).toHaveLength(1)
  })

  it('throws Missing ENS_HOT_KEY before any chain client is created', async () => {
    delete process.env.ENS_HOT_KEY
    const { chain, methods } = fakeChain()
    let chainMade = false
    await expect(
      runNegative({
        hotKey: () => need('ENS_HOT_KEY') as Hex,
        ensName: () => NAME,
        chain: () => {
          chainMade = true
          return chain
        },
        log: () => {},
      }),
    ).rejects.toThrow(/Missing ENS_HOT_KEY/)
    expect(chainMade).toBe(false)
    expect(methods).toHaveLength(0)
  })
})
