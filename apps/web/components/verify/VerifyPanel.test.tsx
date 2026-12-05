// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { REVEAL_GRACE_SECONDS } from '@ghost/protocol/constants'
import fortuneValid from '@ghost/protocol/fixtures/fortune-valid.json'
import missingReveal from '@ghost/protocol/fixtures/missing-reveal.json'
import valid from '@ghost/protocol/fixtures/valid.json'
import { loadRound, inputOf, type RawFixture, type Round } from './input'
import { closesAtMs } from './model'
import { swapLookup } from './swap'
import { VerifyPanel } from './VerifyPanel'

vi.mock('./input', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./input')>()),
  loadRound: vi.fn(),
}))
vi.mock('./swap', () => ({
  swapLookup: vi.fn(async () => ({ swapOf: null, missing: 'rpc_missing' })),
}))

const GRACE = REVEAL_GRACE_SECONDS * 1000
const STEP = 150
const roundOf = (f: unknown, unparsed: Round['unparsed'] = []): Round => ({
  input: inputOf(f as RawFixture),
  unparsed,
})
const SWAP_TX = '0x' + 'ab'.repeat(32)
// The valid race fixture with its reveal pointing at a swap, so rule 6 runs.
const swapRound = (): Round => {
  const base = roundOf(valid)
  const reveal = base.input.reveal!
  return { ...base, input: { ...base.input, reveal: { ...reveal, message: { ...reveal.message, swapTx: SWAP_TX } } as typeof reveal } }
}

let reduced = false
let host: HTMLDivElement
let root: Root

const rows = () => [...host.querySelectorAll('li')]
const okRows = () => rows().filter((li) => li.querySelector('.border-win')).length
const header = () => host.querySelector('h2') as HTMLElement
const switchButton = () => host.querySelector('button[role="switch"]') as HTMLButtonElement | null
const realTimeout = globalThis.setTimeout
const advance = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms))
// The WebCrypto digest in checkRound settles on the real event loop, so wait for it in real time.
async function until(cond: () => boolean) {
  for (let i = 0; i < 5000 && !cond(); i++) {
    await act(() => new Promise<void>((done) => realTimeout(done, 1)))
  }
}
const waitForRun = () => until(() => !!host.querySelector('h2'))
async function settle() {
  await waitForRun()
  for (let i = 0; i < 6; i++) await advance(STEP)
}

async function render(round: Round, id = round.input.id) {
  vi.mocked(loadRound).mockResolvedValue(round)
  await act(async () => root.render(<VerifyPanel id={id} />))
  await waitForRun()
}

beforeEach(() => {
  vi.useFakeTimers()
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  reduced = false
  window.matchMedia = vi.fn(
    (query: string) =>
      ({ matches: reduced, media: query, addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList,
  )
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
  vi.clearAllMocks()
})

describe('VerifyPanel', () => {
  it('turns the fortune rows green one per 150 ms and the header only after all settle', async () => {
    await render(roundOf(fortuneValid))
    expect(rows()).toHaveLength(5)
    expect(okRows()).toBe(0)
    expect(header().textContent).toBe('Checking…')

    for (let shown = 1; shown <= 4; shown++) {
      await advance(STEP)
      expect(okRows()).toBe(shown)
      expect(header().textContent).toBe('Checking…')
      expect(header().className).not.toContain('text-win')
    }
    await advance(STEP)
    expect(okRows()).toBe(5)
    expect(header().textContent).toBe('Verified: all checks pass')
    expect(header().className).toContain('text-win')
  })

  it('shows the verdict as a bordered label and the checks in two columns on desktop', async () => {
    await render(roundOf(fortuneValid))
    await settle()
    expect(header().className).toContain('border-win')
    expect(host.querySelector('ol')!.className).toContain('md:grid-cols-2')
  })

  it('shows every row at once under prefers-reduced-motion', async () => {
    reduced = true
    await render(roundOf(fortuneValid))
    expect(okRows()).toBe(5)
    expect(header().textContent).toBe('Verified: all checks pass')
  })

  it('keeps the header neutral and never green while the reveal is in its grace period', async () => {
    const round = roundOf(missingReveal)
    vi.setSystemTime(closesAtMs(round.input)! + GRACE - 10_000)
    await render(round)
    await settle()
    expect(header().textContent).toBe('Waiting: No reveal yet.')
    expect(header().className).toContain('text-muted')
    expect(host.querySelector('.border-fail')).toBeNull()
  })

  it('turns red with reveal_missing at the end of the grace period', async () => {
    const round = roundOf(missingReveal)
    vi.setSystemTime(closesAtMs(round.input)! + GRACE)
    await render(round)
    await settle()
    expect(header().textContent).toBe('Verify failed: No reveal within the grace period.')
    expect(header().className).toContain('text-fail')
  })

  it('turns the header red with the commitment reason when the tamper switch is on', async () => {
    await render(roundOf(fortuneValid))
    await settle()
    expect(header().className).toContain('text-win')

    await act(async () => switchButton()!.click())
    await settle()

    expect(header().textContent).toBe('Verify failed: Commitment does not match the revealed plan and salt.')
    expect(header().className).toContain('text-fail')
    expect(header().className).toContain('border-fail')
    expect(host.textContent).toContain('Tampered copy: salt changed')
  })

  it('looks up the swap once for the round, not again on each tamper toggle', async () => {
    await render(roundOf(fortuneValid))
    await settle()
    await act(async () => switchButton()!.click())
    await settle()
    await act(async () => switchButton()!.click())
    await settle()
    expect(swapLookup).toHaveBeenCalledTimes(1)
  })

  it('regression guard: does not check a new round with the swap of the round before', async () => {
    const round = swapRound()
    const swapOf = vi.fn(async () => ({ observation: { hash: '0x', found: true, direction: 'UP' as const, sizeUsd: 5 }, mined: true }))
    vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf, missing: 'rpc_missing' }).mockReturnValueOnce(new Promise(() => {}))
    await render(round)
    await settle()
    const before = swapOf.mock.calls.length
    expect(before).toBeGreaterThan(0)

    const nextId = 'r-2026-12-05T11:00Z'
    vi.mocked(loadRound).mockResolvedValue({ ...round, input: { ...round.input, id: nextId as Round['input']['id'], ghost: 'other.example.eth' } })
    await act(async () => root.render(<VerifyPanel id={nextId} />))
    await advance(STEP * 6)
    expect(swapOf.mock.calls.length).toBe(before)
  })

  it('shows no verdict of the previous run, or its tamper state, while the tamper check is in flight', async () => {
    const RECHECK = 15_000
    let calls = 0
    const lookup = vi.fn(async () => {
      calls++
      // Call 2 is a re-check and call 3 the tamper check; neither settles, so the panel stays in flight.
      if (calls >= 2) return new Promise<never>(() => {})
      return { observation: { hash: SWAP_TX, found: false, direction: null, sizeUsd: null }, mined: false }
    })
    vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
    await render(swapRound())
    await settle()
    await advance(RECHECK)
    expect(calls).toBe(2)

    await act(async () => switchButton()!.click())
    expect(calls).toBe(3)
    expect(host.querySelector('h2')).toBeNull()
    expect(host.textContent).not.toContain('Tampered copy')
    expect(host.textContent).not.toContain('Verified: all checks pass')
  })

  describe('swap not found yet', () => {
    const RECHECK = 15_000
    // Each rule 6 check asks the swap observation again; the observation is found only once `found()` says so.
    const swapOf = (found: () => boolean) =>
      vi.fn(async () => ({
        observation: { hash: SWAP_TX, found: found(), direction: found() ? ('UP' as const) : null, sizeUsd: found() ? 5 : null },
        mined: found(),
      }))
    const notFound = () => ({ observation: { hash: SWAP_TX, found: false, direction: null, sizeUsd: null }, mined: false })
    const checks = (fn: { mock: { calls: unknown[] } }) => fn.mock.calls.length
    const flush = () => act(async () => { for (let i = 0; i < 50; i++) await new Promise<void>((done) => realTimeout(done, 1)) })

    it('re-checks a swap that is not found every 15 s, at most 8 times', async () => {
      const lookup = swapOf(() => false)
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      expect(checks(lookup)).toBe(1)

      await advance(RECHECK - 1000)
      expect(checks(lookup)).toBe(1)
      await advance(1000)
      expect(checks(lookup)).toBe(2)
      for (let i = 3; i <= 9; i++) {
        await advance(RECHECK)
        expect(checks(lookup)).toBe(i)
      }
      await advance(RECHECK * 5)
      expect(checks(lookup)).toBe(9)
    })

    it('stops re-checking once the swap is found', async () => {
      let found = false
      const lookup = swapOf(() => found)
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      found = true
      await advance(RECHECK)
      expect(checks(lookup)).toBe(2)
      for (let i = 0; i < 50; i++) await act(() => new Promise<void>((done) => realTimeout(done, 1)))
      await advance(RECHECK * 5)
      expect(checks(lookup)).toBe(2)
    })

    it('stops re-checking when the panel unmounts', async () => {
      const lookup = swapOf(() => false)
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      await act(async () => root.unmount())
      root = createRoot(host)
      await advance(RECHECK * 5)
      expect(checks(lookup)).toBe(1)
    })

    it('keeps the header and an open evidence row when a re-check still says not found', async () => {
      const lookup = vi.fn(async () => notFound())
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      const first = rows()[0]!
      await act(async () => first.querySelector('button')!.click())
      expect(first.querySelector('pre')).not.toBeNull()
      const headerBefore = header().textContent

      await advance(RECHECK)
      await flush()
      expect(checks(lookup)).toBe(2)
      expect(rows()[0]).toBe(first)
      expect(first.querySelector('pre')).not.toBeNull()
      expect(header().textContent).toBe(headerBefore)
      expect(header().textContent).not.toBe('Checking…')
    })

    it('does not poll a mined receipt that reverted, and says so', async () => {
      const lookup = vi.fn(async () => ({ observation: { hash: SWAP_TX, found: false, direction: null, sizeUsd: null }, mined: true }))
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      expect(header().textContent).toBe('Verify failed: The swap was mined and reverted on Sepolia.')
      await advance(RECHECK * 3)
      expect(checks(lookup)).toBe(1)
    })

    it('keeps polling after one transient RPC error, inside the same 8 re-checks', async () => {
      let n = 0
      const lookup = vi.fn(async () => {
        n++
        if (n === 2) throw new Error('timeout')
        return notFound()
      })
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      await advance(RECHECK)
      await flush()
      expect(checks(lookup)).toBe(2)
      expect(host.textContent).toContain('Could not reach the Sepolia RPC.')

      for (let i = 3; i <= 9; i++) {
        await advance(RECHECK)
        expect(checks(lookup)).toBe(i)
      }
      await advance(RECHECK * 5)
      expect(checks(lookup)).toBe(9)
    })

    it('retries a failed ENS lookup on each re-check', async () => {
      const lookup = swapOf(() => true)
      vi.mocked(swapLookup)
        .mockResolvedValueOnce({ swapOf: null, missing: 'rpc_error' })
        .mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      expect(swapLookup).toHaveBeenCalledTimes(1)
      expect(host.textContent).toContain('Could not reach the Sepolia RPC.')

      await advance(RECHECK)
      expect(swapLookup).toHaveBeenCalledTimes(2)
      await until(() => !host.textContent.includes('Could not reach the Sepolia RPC.'))
      expect(host.textContent).not.toContain('Could not reach the Sepolia RPC.')
      expect(checks(lookup)).toBe(1)
    })

    it('gives up a failing ENS lookup after the same 8 re-checks', async () => {
      for (let i = 0; i < 9; i++) vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: null, missing: 'rpc_error' })
      await render(swapRound())
      await settle()
      // One act per tick: React applies each tick's state change before the next one fires.
      for (let i = 0; i < 20; i++) await advance(RECHECK)
      expect(swapLookup).toHaveBeenCalledTimes(9)
    })

    it('retries a swap read that fails on the first check', async () => {
      let n = 0
      const lookup = vi.fn(async () => {
        n++
        if (n === 1) throw new Error('timeout')
        return { observation: { hash: SWAP_TX, found: true, direction: 'UP' as const, sizeUsd: 5 }, mined: true }
      })
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      expect(host.textContent).toContain('Could not reach the Sepolia RPC.')

      await advance(RECHECK)
      expect(checks(lookup)).toBe(2)
      await until(() => !host.textContent.includes('Could not reach the Sepolia RPC.'))
      expect(host.textContent).not.toContain('Could not reach the Sepolia RPC.')
    })

    it('keeps the 8-check budget across tamper toggles', async () => {
      const lookup = swapOf(() => false)
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      for (let i = 0; i < 3; i++) await advance(RECHECK)
      expect(checks(lookup)).toBe(4)

      for (let i = 0; i < 2; i++) {
        await act(async () => switchButton()!.click())
        await settle()
      }
      expect(checks(lookup)).toBe(6)

      for (let i = 0; i < 20; i++) await advance(RECHECK)
      expect(checks(lookup)).toBe(11)
    })

    it('does not poll again after the 8 re-checks, when tamper toggles flip the swap to pending', async () => {
      let tampered = false
      const lookup = vi.fn(async () =>
        tampered
          ? { observation: { hash: SWAP_TX, found: false, direction: null, sizeUsd: null }, mined: true }
          : notFound(),
      )
      vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf: lookup, missing: 'rpc_missing' })
      await render(swapRound())
      await settle()
      for (let i = 0; i < 8; i++) await advance(RECHECK)
      expect(checks(lookup)).toBe(9)

      tampered = true
      await act(async () => switchButton()!.click())
      await flush()
      await settle()
      expect(checks(lookup)).toBe(10)

      tampered = false
      await act(async () => switchButton()!.click())
      await flush()
      await settle()
      expect(checks(lookup)).toBe(11)
      await advance(RECHECK * 3)
      expect(checks(lookup)).toBe(11)
    })
  })

  it('offers no tamper switch when nothing was revealed', async () => {
    await render(roundOf(missingReveal))
    expect(switchButton()).toBeNull()
    expect(host.textContent).toContain('Nothing revealed to tamper with.')
    expect(host.textContent).not.toContain('Tampered copy')
  })

  it('lists Mirror messages that could not be parsed', async () => {
    const unparsed = [{ ref: { topicId: '0.0.5', sequence: 3, url: 'https://example.test/m/3' }, reason: 'bad json' }]
    await render(roundOf(fortuneValid, unparsed as never))
    expect(host.textContent).toContain('1 Mirror message(s) could not be parsed')
    expect(host.querySelector('a[href="https://example.test/m/3"]')).not.toBeNull()
  })
})
