import { privateKeyToAccount } from 'viem/accounts'
import { describe, expect, it } from 'vitest'
import { probe, type Deps } from './route.js'

// Public test key (Hardhat account 0); never holds funds.
const EVM_KEY = '0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80'
const SWAPPER = privateKeyToAccount(EVM_KEY).address

type Body = Record<string, unknown>
type Answer = (path: string, body: Body) => [number, string] | 'throw'

const quoteJson = (amountOut: string, quoteId: string): string =>
  JSON.stringify({ routing: 'CLASSIC', quote: { quoteId, output: { amount: amountOut }, route: [[{ type: 'v3-pool' }]] } })

const happy: Answer = (path, body) => {
  if (path === '/v1/check_approval') return [200, '{"approval":null}']
  if (body.tokenInChainId === 1) return [200, quoteJson('3412550000', 'main-q')]
  return [200, quoteJson('990000', `q-${String(body.tokenInChainId)}`)]
}

function harness(answer: Answer, overrides: Partial<Deps> = {}) {
  const clock = { t: 0 }
  const calls: { path: string; body: Body; at: number }[] = []
  const fake = (async (input: string | URL | Request, init?: RequestInit) => {
    const path = new URL(String(input)).pathname
    const body = JSON.parse(String(init?.body)) as Body
    calls.push({ path, body, at: clock.t })
    const reply = answer(path, body)
    if (reply === 'throw') throw new Error('socket hang up')
    return new Response(reply[1], { status: reply[0] })
  }) as typeof fetch
  const out: string[] = []
  const err: string[] = []
  const deps: Deps = {
    apiKey: 'test-key',
    evmKey: EVM_KEY,
    fetch: fake,
    now: () => clock.t,
    sleep: async (ms) => {
      clock.t += ms
    },
    out: (text) => out.push(text),
    err: (text) => err.push(text),
    ...overrides,
  }
  return { deps, calls, out, err }
}

describe('probe', () => {
  it('prints a usable row per chain, picks the first usable testnet and never calls /swap', async () => {
    const h = harness(happy)
    expect(await probe(h.deps)).toBe(0)
    expect(h.out[0]).toMatch(/^chain=1 status=usable http=200 amountOut=3412550000 quoteId=main-q .*priceUsd=3412.55$/)
    expect(h.out[1]).toMatch(/^chain=11155111 status=usable http=200 amountOut=990000 quoteId=q-11155111/)
    expect(h.out[2]).toMatch(/^chain=1301 status=usable/)
    expect(h.out.at(-1)).toBe('SWAP_CHAIN_ID=11155111')
    expect(h.calls.some((c) => c.path.endsWith('/swap'))).toBe(false)
    expect(h.calls.map((c) => c.path)).toEqual([
      '/v1/quote',
      '/v1/check_approval',
      '/v1/quote',
      '/v1/check_approval',
      '/v1/quote',
    ])
    for (const c of h.calls.filter((call) => call.path === '/v1/quote')) {
      expect(c.body).toMatchObject({ swapper: SWAPPER, amount: '1000000000000000000', type: 'EXACT_INPUT' })
    }
  })

  it('captures a 4xx error body verbatim and moves on to the next testnet', async () => {
    const h = harness((path, body) => {
      if (body.tokenInChainId === 11155111 && path === '/v1/quote') {
        return [400, '{"errorCode":"NO_ROUTE","detail":"no pool"}\n{"second":"line"}']
      }
      return happy(path, body)
    })
    expect(await probe(h.deps)).toBe(0)
    expect(h.out).toContain('chain=11155111 status=error http=400 error={"errorCode":"NO_ROUTE","detail":"no pool"}')
    expect(h.out.join('\n')).not.toContain('second')
    expect(h.out.at(-1)).toBe('SWAP_CHAIN_ID=1301')
  })

  it('keeps at most one request per 200 ms, so five per second at most', async () => {
    const h = harness(happy)
    await probe(h.deps)
    expect(h.calls.length).toBe(5)
    for (let i = 1; i < h.calls.length; i++) {
      expect(h.calls[i]!.at - h.calls[i - 1]!.at).toBeGreaterThanOrEqual(200)
    }
  })

  it('exits 1 naming UNISWAP_API_KEY when the key is unset, without any request', async () => {
    const h = harness(happy, { apiKey: '' })
    expect(await probe(h.deps)).toBe(1)
    expect(h.err.join('\n')).toContain('UNISWAP_API_KEY')
    expect(h.calls).toEqual([])
  })

  it('exits 1 naming GHOST_EVM_KEY when the key is unset or invalid', async () => {
    const unset = harness(happy, { evmKey: '' })
    expect(await probe(unset.deps)).toBe(1)
    expect(unset.err.join('\n')).toContain('GHOST_EVM_KEY')
    const bad = harness(happy, { evmKey: '0x1234' })
    expect(await probe(bad.deps)).toBe(1)
    expect(bad.calls).toEqual([])
  })

  it('exits 2 when the mainnet quote fails, still probing the testnets', async () => {
    const h = harness((path, body) => (body.tokenInChainId === 1 ? [500, 'upstream down'] : happy(path, body)))
    expect(await probe(h.deps)).toBe(2)
    expect(h.out[0]).toBe('chain=1 status=error http=500 error=upstream down')
    expect(h.out.at(-1)).toBe('SWAP_CHAIN_ID=11155111')
  })

  it('exits 2 and says no usable testnet route when both testnets fail', async () => {
    const h = harness((path, body) => (body.tokenInChainId === 1 ? happy(path, body) : [404, '{"errorCode":"NO_ROUTE"}']))
    expect(await probe(h.deps)).toBe(2)
    expect(h.out.at(-1)).toBe('no usable testnet route')
  })

  it('warns but exits 0 when the mainnet price is outside the sanity band', async () => {
    const h = harness((path, body) => (body.tokenInChainId === 1 ? [200, quoteJson('100000000', 'low')] : happy(path, body)))
    expect(await probe(h.deps)).toBe(0)
    expect(h.err.join('\n')).toContain('outside 500 to 20000')
    expect(h.out[0]).toContain('priceUsd=100')
  })

  it('asks for classic protocols and BEST_PRICE on every quote so the mainnet reply is never a UniswapX order', async () => {
    const h = harness(happy)
    await probe(h.deps)
    for (const c of h.calls.filter((call) => call.path === '/v1/quote')) {
      expect(c.body.routingPreference).toBe('BEST_PRICE')
      expect(c.body.protocols).toEqual(['V2', 'V3', 'V4'])
    }
  })

  it('reports a mainnet DUTCH_V2 reply with its routing value and exits 2', async () => {
    const dutch = JSON.stringify({ routing: 'DUTCH_V2', quote: { orderInfo: { outputs: [] } } })
    const h = harness((path, body) => (body.tokenInChainId === 1 ? [200, dutch] : happy(path, body)))
    expect(await probe(h.deps)).toBe(2)
    expect(h.out[0]).toContain('chain=1 status=error http=200 error=no usable amountOut in quote response: routing=DUTCH_V2')
    expect(h.out.at(-1)).toBe('SWAP_CHAIN_ID=11155111')
  })

  it('keeps the first line of a non-JSON 200 body in the error row', async () => {
    const h = harness((path, body) => (body.tokenInChainId === 1 ? [200, '<html>\nmaintenance</html>'] : happy(path, body)))
    expect(await probe(h.deps)).toBe(2)
    expect(h.out[0]).toBe('chain=1 status=error http=200 error=no usable amountOut in quote response: routing=undefined first line=<html>')
  })

  it('keeps the routing value and first body line of a 200 reply without an amount', async () => {
    const reply = '{"routing":"PRIORITY","errorCode":"NO_ROUTE"}'
    const h = harness((path, body) => (body.tokenInChainId === 1 ? [200, reply] : happy(path, body)))
    await probe(h.deps)
    expect(h.out[0]).toBe(`chain=1 status=error http=200 error=no usable amountOut in quote response: routing=PRIORITY first line=${reply}`)
  })

  it('reports a network failure as an error row without a status', async () => {
    const h = harness((path, body) => (body.chainId === 11155111 && path === '/v1/check_approval' ? 'throw' : happy(path, body)))
    expect(await probe(h.deps)).toBe(0)
    expect(h.out).toContain('chain=11155111 status=error http=- error=network error: socket hang up')
    expect(h.out.at(-1)).toBe('SWAP_CHAIN_ID=1301')
  })
})
