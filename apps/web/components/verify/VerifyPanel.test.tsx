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
async function waitForRun() {
  for (let i = 0; i < 5000 && !host.querySelector('section'); i++) {
    await act(() => new Promise<void>((done) => realTimeout(done, 1)))
  }
}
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

  it('does not check a new round with the swap of the round before', async () => {
    const base = roundOf(valid)
    const reveal = base.input.reveal!
    const round: Round = { ...base, input: { ...base.input, reveal: { ...reveal, message: { ...reveal.message, swapTx: '0x' + 'ab'.repeat(32) } } as typeof reveal } }
    const swapOf = vi.fn(async () => ({ hash: '0x', found: true, direction: 'UP' as const, sizeUsd: 5 }))
    vi.mocked(swapLookup).mockResolvedValueOnce({ swapOf, missing: 'rpc_missing' }).mockReturnValueOnce(new Promise(() => {}))
    await render(round)
    await settle()
    const before = swapOf.mock.calls.length
    expect(before).toBeGreaterThan(0)

    const nextId = 'r-2026-12-05T11:00Z'
    vi.mocked(loadRound).mockResolvedValue({ ...round, input: { ...round.input, id: nextId as Round['input']['id'], ghost: 'other.example.eth' } })
    await act(async () => root.render(<VerifyPanel id={nextId} />))
    await settle()
    expect(swapOf.mock.calls.length).toBe(before)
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
