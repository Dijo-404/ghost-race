import { describe, expect, it, vi } from 'vitest'
import { readHbarBalance } from './balance'

const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }))

describe('readHbarBalance', () => {
  it('reads the tinybar balance of the account from the Mirror Node', async () => {
    const fetchFn = reply(200, { account: '0.0.1234', balance: { balance: 50000000, timestamp: '1.0' } })
    expect(await readHbarBalance('0.0.1234', fetchFn)).toEqual({ state: 'known', tinybar: '50000000' })
    expect(fetchFn).toHaveBeenCalledWith(expect.stringMatching(/\/api\/v1\/accounts\/0\.0\.1234$/))
  })

  it('reports a zero balance as known zero, not as unknown', async () => {
    expect(await readHbarBalance('0.0.1234', reply(200, { balance: { balance: 0 } }))).toEqual({ state: 'known', tinybar: '0' })
  })

  it('reports a missing account as missing, not as a balance', async () => {
    expect(await readHbarBalance('0.0.1234', reply(404, { _status: { messages: [] } }))).toEqual({ state: 'missing' })
  })

  it('reports unknown when the Mirror Node errors', async () => {
    expect(await readHbarBalance('0.0.1234', reply(503, {}))).toEqual({ state: 'unknown' })
  })

  it('reports unknown when the request fails or the network is down', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })
    expect(await readHbarBalance('0.0.1234', fetchFn)).toEqual({ state: 'unknown' })
  })

  it('reports unknown for a body without a usable balance', async () => {
    expect(await readHbarBalance('0.0.1234', reply(200, { balance: { balance: '50' } }))).toEqual({ state: 'unknown' })
    expect(await readHbarBalance('0.0.1234', reply(200, { balance: { balance: -1 } }))).toEqual({ state: 'unknown' })
    expect(await readHbarBalance('0.0.1234', reply(200, {}))).toEqual({ state: 'unknown' })
  })

  it('does not call the Mirror Node for an account ID that is not 0.0.N', async () => {
    const fetchFn = reply(200, { balance: { balance: 1 } })
    expect(await readHbarBalance('0.0.1234/../x', fetchFn)).toEqual({ state: 'unknown' })
    expect(fetchFn).not.toHaveBeenCalled()
  })
})
