import { describe, expect, it } from 'vitest'
import { custom, encodeErrorResult, encodeFunctionData, HttpRequestError, type Address, type Hex } from 'viem'
import { privateKeyToAccount } from 'viem/accounts'
import { dnsName, resolverAbi } from './ens.js'
import { need } from './env.js'
import { runNegative, SET_ADDR_GAS, SET_TEXT_GAS, viemChain, type Chain } from './negative.js'

const KEY = `0x${'01'.repeat(32)}` as Hex
const HOT: Address = privateKeyToAccount(KEY).address
const NAME = 'moth.ghost-run.eth'
const TEXT_HASH = `0x${'aa'.repeat(32)}` as Hex
const REVERT_HASH = `0x${'bb'.repeat(32)}` as Hex
const PAYOUT = '0x000000000000000000000000000000000000dEaD'
const UNAUTHORISED = encodeErrorResult({
  abi: resolverAbi,
  errorName: 'EACUnauthorizedAccountRoles',
  args: [0xc6bb06cb7f92603de181bf256cd16846b93b752a170ff24824098b31aa008a7en, 1n, HOT],
})
const UNKNOWN_SELECTOR = '0x4b8c4e9a' as Hex
const SET_ADDR = encodeFunctionData({ abi: resolverAbi, functionName: 'setAddress', args: [dnsName(NAME), 60n, PAYOUT] })

type Opts = {
  textStatus?: 'success' | 'reverted'
  simulateError?: unknown
  broadcastStatus?: 'success' | 'reverted'
}

function fakeChain(opts: Opts = {}) {
  const { textStatus = 'success', simulateError, broadcastStatus = 'reverted' } = opts
  const methods: string[] = []
  const sent: { data: Hex; gas: bigint }[] = []
  const chain: Chain = {
    readText: async () => {
      methods.push('readText')
      return 'old-value'
    },
    simulateSetAddr: async () => {
      methods.push('simulateSetAddr')
      if (simulateError !== undefined) throw simulateError
    },
    sendTransaction: async ({ data, gas }) => {
      methods.push('sendTransaction')
      sent.push({ data, gas })
      return sent.length === 1 ? TEXT_HASH : REVERT_HASH
    },
    waitForTransactionReceipt: async ({ hash }) => {
      methods.push('waitForTransactionReceipt')
      return { status: hash === TEXT_HASH ? textStatus : broadcastStatus, blockNumber: 4242n }
    },
  }
  return { chain, methods, sent }
}

function deps(chain: Chain, lines: string[]) {
  return { hotKey: () => KEY, ensName: () => NAME, chain: () => chain, log: (line: string) => lines.push(line) }
}

// Answers the RPC calls viem makes for a Sepolia send and records each method. eth_call with the setAddress selector reverts with the given error data.
function rpcFake(opts: { callError: unknown; broadcastStatus?: 'success' | 'reverted' }) {
  const { callError, broadcastStatus = 'reverted' } = opts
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
        if (data.startsWith(SET_ADDR.slice(0, 10))) throw callError
        return '0x'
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
          from: HOT,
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

// Keeps the real viem send and simulate path, and skips only the text read, which needs the UR.
function rpcChain(rpc: ReturnType<typeof rpcFake>) {
  return { ...viemChain(custom(rpc), KEY), readText: async () => 'old-value' }
}

describe('negative script', () => {
  it('fails when the simulation succeeds: scope not enforced, no setAddress broadcast', async () => {
    const { chain, sent } = fakeChain()
    await expect(runNegative(deps(chain, []))).rejects.toThrow('payout address changed: scope not enforced')
    expect(sent).toHaveLength(1)
  })

  it('stops before any setAddress when the setText receipt is reverted', async () => {
    const { chain, methods, sent } = fakeChain({ textStatus: 'reverted', simulateError: new Error('unused') })
    await expect(runNegative(deps(chain, []))).rejects.toThrow(/setText ghostrace\.record receipt is reverted/)
    expect(sent).toHaveLength(1)
    expect(methods).not.toContain('simulateSetAddr')
  })

  it('fails when the setAddress broadcast does not end reverted', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNAUTHORISED }, broadcastStatus: 'success' })
    await expect(runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: () => {} })).rejects.toThrow(
      /expected reverted/,
    )
  })

  it('uses the fixed gas limits and never calls estimateGas on the success path', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNAUTHORISED } })
    await runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: () => {} })
    expect(rpc.methods).not.toContain('eth_estimateGas')
  })

  it('passes the fixed setText gas before the simulation', async () => {
    const { chain, sent } = fakeChain({ simulateError: new Error('stop before broadcast') })
    await expect(runNegative(deps(chain, []))).rejects.toThrow('stop before broadcast')
    expect(sent[0]?.gas).toBe(SET_TEXT_GAS)
    expect(SET_TEXT_GAS).toBe(150_000n)
    expect(SET_ADDR_GAS).toBe(100_000n)
  })

  it('sends the reverted setAddress over RPC with explicit gas and prints the README block', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNAUTHORISED } })
    const lines: string[] = []
    await runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: (line) => lines.push(line) })
    expect(rpc.methods.filter((m) => m === 'eth_sendRawTransaction')).toHaveLength(2)
    expect(rpc.methods).not.toContain('eth_sendTransaction')
    expect(rpc.methods).not.toContain('eth_estimateGas')
    expect(lines).toContain(`setAddress tx (reverted): ${REVERT_HASH}`)
    expect(lines).toContain(`https://sepolia.etherscan.io/tx/${REVERT_HASH}`)
    expect(lines).toContain(`NEGATIVE_TX_HASH=${REVERT_HASH}`)
    expect(lines).toContain('revert error: EACUnauthorizedAccountRoles')
    expect(lines).toContain(`  Failed setAddr (ghost hot key, reverted): ${REVERT_HASH}`)
  })

  it('fails with no broadcast when the simulation reverts with an unknown selector', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNKNOWN_SELECTOR } })
    await expect(runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: () => {} })).rejects.toThrow(
      /expected EACUnauthorizedAccountRoles/,
    )
    expect(rpc.methods.filter((m) => m === 'eth_sendRawTransaction')).toHaveLength(1)
  })

  it('fails with no broadcast when the simulation reverts with a different named error', async () => {
    const other = encodeErrorResult({
      abi: [{ type: 'error', name: 'Error', inputs: [{ name: 'message', type: 'string' }] }],
      errorName: 'Error',
      args: ['not authorised'],
    })
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: other } })
    await expect(runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: () => {} })).rejects.toThrow(
      /expected EACUnauthorizedAccountRoles/,
    )
    expect(rpc.methods.filter((m) => m === 'eth_sendRawTransaction')).toHaveLength(1)
  })

  it('rethrows a non-revert simulation failure with no broadcast', async () => {
    const httpError = new HttpRequestError({ url: 'https://rpc.test', status: 429, body: {}, details: 'Too Many Requests' })
    const { chain, sent } = fakeChain({ simulateError: httpError })
    await expect(runNegative(deps(chain, []))).rejects.toBe(httpError)
    expect(sent).toHaveLength(1)
  })

  it.each([
    ['simulation succeeds', () => fakeChain(), /payout address changed/],
    ['setText reverted', () => fakeChain({ textStatus: 'reverted' }), /receipt is reverted/],
    ['simulation reverts with a foreign error', () => fakeChain({ simulateError: new Error('boom') }), /boom/],
  ] as const)('%s never prints the hot key', async (_label, make, expected) => {
    const lines: string[] = []
    const error = await runNegative(deps(make().chain, lines)).then(
      () => '',
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    )
    expect(error).toMatch(expected)
    const output = [...lines, error].join('\n')
    for (const secret of [KEY, KEY.slice(2)]) expect(output).not.toContain(secret)
  })

  it('prints the README block without the hot key on a full reverted run', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNAUTHORISED } })
    const lines: string[] = []
    await runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: (line) => lines.push(line) })
    expect(lines.length).toBeGreaterThan(0)
    for (const secret of [KEY, KEY.slice(2)]) expect(lines.join('\n')).not.toContain(secret)
  })

  it('never prints the hot key when the unknown-selector refusal is thrown over RPC', async () => {
    const rpc = rpcFake({ callError: { code: 3, message: 'execution reverted', data: UNKNOWN_SELECTOR } })
    const error = await runNegative({ hotKey: () => KEY, ensName: () => NAME, chain: () => rpcChain(rpc), log: () => {} }).then(
      () => '',
      (err: unknown) => (err instanceof Error ? err.message : String(err)),
    )
    expect(error).toMatch(/expected EACUnauthorizedAccountRoles/)
    expect(error).not.toContain(KEY.slice(2))
  })

  it('throws Missing ENS_HOT_KEY before any chain client is created', async () => {
    const saved = process.env.ENS_HOT_KEY
    delete process.env.ENS_HOT_KEY
    try {
      let chainMade = false
      await expect(
        runNegative({
          hotKey: () => need('ENS_HOT_KEY') as Hex,
          ensName: () => NAME,
          chain: () => {
            chainMade = true
            return fakeChain().chain
          },
          log: () => {},
        }),
      ).rejects.toThrow(/Missing ENS_HOT_KEY/)
      expect(chainMade).toBe(false)
    } finally {
      if (saved !== undefined) process.env.ENS_HOT_KEY = saved
    }
  })
})
