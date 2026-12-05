// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { loadLanding, type LandingData, type LandingSource } from '../../lib/landing'
import { mockCurrentRound, mockGhostStats, mockHealth, mockLedger } from '../../lib/mock'
import { getRecentRounds } from '../../lib/rounds'
import { landingMetadata } from './meta'
import { LandingPage } from './LandingPage'

const mockSource: LandingSource = {
  currentRound: async () => mockCurrentRound('entry'),
  ghost: async () => mockGhostStats(),
  health: async () => mockHealth(),
  ledger: async () => mockLedger(),
  recent: getRecentRounds,
}
const failingSource = async (): Promise<never> => {
  throw new Error('down')
}
const deadSource: LandingSource = {
  currentRound: failingSource,
  ghost: failingSource,
  health: failingSource,
  ledger: failingSource,
  recent: failingSource,
}

beforeAll(() => vi.stubEnv('NEXT_PUBLIC_USE_MOCK', 'true'))
afterAll(() => vi.unstubAllEnvs())

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function render(load: () => Promise<LandingData>) {
  await act(async () => root.render(<LandingPage load={load} />))
  for (let i = 0; i < 10; i++) await act(() => Promise.resolve())
}

const text = () => host.textContent ?? ''
const link = (name: string) => [...host.querySelectorAll('a')].filter((a) => a.textContent?.trim().startsWith(name))
const heading = (id: string) => host.querySelector(`#${id}`)

describe('landing page with live data', () => {
  it('shows the headline, the sections and both calls to action', async () => {
    await render(() => loadLanding(mockSource))

    expect(host.querySelector('h1')?.textContent).toBe(
      'Race an AI trader whose move is sealed before the round opens.',
    )
    for (const id of ['how-title', 'rules-title', 'ghost-title', 'ledger-title', 'built-title', 'faq-title', 'cta-title']) {
      expect(heading(id), id).not.toBeNull()
    }
    const launch = link('Launch app')
    expect(launch.length).toBeGreaterThan(0)
    expect(launch.every((a) => a.getAttribute('href') === '/app')).toBe(true)
    const verify = link('Verify a round')
    expect(verify.length).toBeGreaterThan(0)
    expect(verify.every((a) => a.getAttribute('href') === '/verify')).toBe(true)
  })

  it('renders the newest round preview and four round portraits', async () => {
    const data = await loadLanding(mockSource)
    await render(() => loadLanding(mockSource))
    expect(data.proof).toHaveLength(4)
    expect(host.querySelectorAll('article')).toHaveLength(5)
    expect(host.querySelector('figure')?.textContent).toContain(data.proof?.[0]?.id ?? '')
  })

  it('renders the live round, the ghost record and the proof table', async () => {
    const data = await loadLanding(mockSource)
    await render(() => loadLanding(mockSource))

    expect(text()).toContain(data.round?.id)
    expect(text()).toContain('0.234')
    expect(text()).toContain('Operational')
    expect(text()).not.toContain('Live data unavailable')
    expect(host.querySelectorAll('section#proof li')).toHaveLength(data.proof?.length ?? 0)
    expect(host.querySelector('section#proof table')).toBeNull()
    expect(link(`Verify ${data.proof?.[0]?.id}`)[0]?.getAttribute('href')).toBe(`/verify/${data.proof?.[0]?.id}`)
  })

  it('reloads the live data every 30 seconds so the countdown and state do not go stale', async () => {
    vi.useFakeTimers()
    try {
      const load = vi.fn(() => loadLanding(mockSource))
      await act(async () => root.render(<LandingPage load={load} />))
      expect(load).toHaveBeenCalledTimes(1)
      await act(async () => {
        vi.advanceTimersByTime(30_000)
      })
      expect(load).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the counters with their sample size and a data as of time', async () => {
    await render(() => loadLanding(mockSource))
    expect(text()).toContain('Rounds scored')
    expect(text()).toContain('n = 5')
    expect(text()).toMatch(/Data as of \d{2}:\d{2}:\d{2} UTC/)
  })
})

describe('landing page when the API is unreachable', () => {
  it('keeps the static copy and both calls to action', async () => {
    await render(() => loadLanding(deadSource))

    expect(host.querySelector('h1')).not.toBeNull()
    expect(heading('rules-title')).not.toBeNull()
    expect(text()).toContain('Live data unavailable')
    expect(text()).toContain('Unreachable')
    expect(link('Launch app')[0]?.getAttribute('href')).toBe('/app')
    expect(link('Verify a round')[0]?.getAttribute('href')).toBe('/verify')
    expect(host.querySelector('section#proof table')).toBeNull()
    expect(host.querySelector('section#proof [role="status"]')?.textContent).toBe('Live data unavailable')
  })

  it('keeps the rest of the page when only the rounds call fails', async () => {
    const roundsDown = { ...mockSource, recent: failingSource }
    await render(() => loadLanding(roundsDown))
    expect(text()).toContain('Live data unavailable')
    expect(text()).toContain('0.234')
    expect(text()).toContain('n = 5')
    expect(host.querySelectorAll('article')).toHaveLength(0)
  })

  it('never shows a made-up number', async () => {
    await render(() => loadLanding(deadSource))
    expect(text()).not.toMatch(/n = \d/)
    expect(text()).not.toContain('0.234')
  })

  it('shows a loading state until the first load settles', async () => {
    await render(() => new Promise<LandingData>(() => {}))
    expect(text()).toContain('Loading')
  })
})

describe('landing page markup', () => {
  it('uses native details for the FAQ', async () => {
    await render(() => loadLanding(mockSource))
    const items = host.querySelectorAll('details')
    expect(items).toHaveLength(4)
    items.forEach((item) => expect(item.querySelector('summary')).not.toBeNull())
  })

  it('has no emoji and no fixed pixel widths that could overflow a phone', async () => {
    await render(() => loadLanding(mockSource))
    expect(text()).not.toMatch(/\p{Extended_Pictographic}/u)
    expect(host.innerHTML).not.toMatch(/(?<![\w-])w-\[\d{3,}px\]/)
  })

  it('declares the page title and social text', () => {
    expect(landingMetadata.title).toContain('Ghost Race')
    expect(landingMetadata.description).toEqual(expect.any(String))
    expect(landingMetadata.openGraph).toMatchObject({ title: landingMetadata.title, type: 'website' })
  })
})
