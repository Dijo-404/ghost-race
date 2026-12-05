import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CurrentRound, GhostStats, Ledger } from '../../lib/api.types'
import type { Panels } from '../../lib/dashboard'
import type { RoundSummary } from '../../lib/rounds'
import type { PickView } from '../race/RaceHome'
import { Dashboard, type DashboardProps } from './Dashboard'

const NOW = Date.parse('2026-12-05T10:55:12Z')
const COMMIT = {
  topicId: '0.0.7001',
  sequence: 1055,
  consensusTimestamp: `${NOW / 1000 - 72}.000000000`,
  url: 'https://hashscan.io/testnet/topic/0.0.7001?s=1055',
}
const ACCOUNT = '0.0.123456'

function round(over: Partial<CurrentRound> = {}): CurrentRound {
  return {
    id: 'r-2026-12-05T10:55Z',
    state: 'entry',
    opensAt: '2026-12-05T10:55:00Z',
    entryClosesAt: '2026-12-05T10:56:00Z',
    closesAt: '2026-12-05T11:00:00Z',
    entryFeeTinybar: '50000000',
    commit: COMMIT,
    openQuote: null,
    serverTime: '2026-12-05T10:55:12Z',
    ...over,
  }
}

const STATS = {
  record: { w: 2, l: 2, t: 1, n: 5, brier: 0.234, fortuneHit: '7/11', updated: null },
} as unknown as GhostStats

const LEDGER = {
  entries: [
    { isTeam: false, source: 'entry' },
    { isTeam: true, source: 'entry' },
  ],
  totals: { revenueTinybar: '150000000', costTinybar: '40000000', netTinybar: '110000000', gasCostWei: '0', distinctOutsidePayers: 1 },
  teamAccounts: [],
} as unknown as Ledger

const RECENT: RoundSummary[] = [
  {
    id: 'r-2026-12-05T10:50Z',
    state: 'revealed',
    opensAt: '2026-12-05T10:50:00Z',
    closesAt: '2026-12-05T10:55:00Z',
    commit: COMMIT,
    ghostDir: 'UP',
    result: { status: 'ok', moveBps: 42, flat: false, ghostCorrect: true },
    resultRef: null,
  },
]

const PANELS: Panels = {
  loadedAt: NOW,
  api: 'operational',
  ghost: true,
  settlement: true,
  stats: STATS,
  ledger: LEDGER,
  recent: RECENT,
}

const IDLE: PickView = { status: 'idle' }

function render(over: Partial<DashboardProps> = {}) {
  const props: DashboardProps = {
    round: round(),
    samples: null,
    nowMs: NOW,
    error: null,
    pick: IDLE,
    onPick: () => {},
    onSit: () => {},
    account: null,
    panels: PANELS,
    ...over,
  }
  return renderToString(<Dashboard {...props} />)
}

// Matches the disabled="" attribute, not the always-present disabled: class variant.
function isDisabled(html: string, label: string): boolean {
  return new RegExp(`<button[^>]* disabled=""[^>]*>${label}</button>`).test(html)
}

function isEnabled(html: string, label: string): boolean {
  return new RegExp(`<button(?:(?! disabled="")[^>])*>${label}</button>`).test(html)
}

describe('Dashboard round states', () => {
  it('enables UP and DOWN in entry with the entry instruction', () => {
    const html = render()
    expect(isEnabled(html, 'UP')).toBe(true)
    expect(isEnabled(html, 'DOWN')).toBe(true)
    expect(html).toContain('Entry is open. Pick UP or DOWN.')
  })

  const reasons: [string, string][] = [
    ['sealed', 'Picks open when the round enters its entry window.'],
    ['racing', 'Entry is closed. The race is running.'],
    ['closed', 'Entry is closed. Waiting for the reveal.'],
    ['revealed', 'Entry is closed. This round is settled.'],
    ['void', 'Entry is closed. This round was void and entries are refunded.'],
  ]
  it.each(reasons)('disables UP and DOWN in %s and says why', (state, reason) => {
    const html = render({ round: round({ state: state as CurrentRound['state'] }) })
    expect(isDisabled(html, 'UP')).toBe(true)
    expect(isDisabled(html, 'DOWN')).toBe(true)
    expect(html).toContain(reason)
  })
})

describe('Dashboard wallet', () => {
  it('asks for a wallet and links to sign in when none is connected', () => {
    const html = render({ account: null })
    expect(html).toContain('Connect a wallet to see your picks.')
    expect(html).toContain('href="/connect"')
    expect(html).not.toContain('href="/picks"')
  })

  it('shows the account and links to the picks page when connected', () => {
    const html = render({ account: ACCOUNT })
    expect(html).toContain(ACCOUNT)
    expect(html).toContain('href="/picks"')
    expect(html).not.toContain('Connect a wallet to see your picks.')
  })

  it('still lets the player pick when no wallet is connected', () => {
    expect(isEnabled(render({ account: null }), 'UP')).toBe(true)
  })
})

describe('Dashboard panels', () => {
  it('shows the ghost record and Brier with the sample size n', () => {
    const html = render()
    expect(html).toContain('2-2-1')
    expect(html).toContain('0.23')
    expect(html).toContain('n = 5')
    expect(html).toContain('href="/ghost"')
  })

  it('shows the ledger in tinybar and links to the ledger', () => {
    const html = render()
    expect(html).toContain('150000000 tinybar')
    expect(html).toContain('110000000 tinybar')
    expect(html).toContain('href="/ledger"')
  })

  it('lists recent rounds with the ghost move, the result and Verify and Replay links', () => {
    const html = render()
    expect(html).toContain('UP 42 bps')
    expect(html).toContain('Ghost correct')
    expect(html).toContain('href="/verify/r-2026-12-05T10%3A50Z"')
    expect(html).toContain('href="/replay/r-2026-12-05T10%3A50Z"')
  })

  it('shows the last commit age and the system status', () => {
    const html = render()
    expect(html).toContain('Last commit')
    expect(html).toContain('1:12 ago')
    expect(html).toContain('OPERATIONAL')
    expect(html).toContain('>up<')
  })
})

describe('Dashboard when the API fails', () => {
  it('shows the round error and marks every panel No data yet', () => {
    const html = render({
      round: null,
      nowMs: null,
      error: { message: 'Could not reach the API.', hint: 'Try again in a few seconds.' },
      panels: { loadedAt: NOW, api: 'unreachable', ghost: null, settlement: null, stats: null, ledger: null, recent: null },
    })
    expect(html).toContain('role="alert"')
    expect(html).toContain('Could not reach the API.')
    expect(html).toContain('UNREACHABLE')
    expect(html).toContain('The API did not return recent rounds.')
    expect(html).not.toContain('tinybar')
    expect(html).not.toContain('>UP<')
  })

  it('shows loading text for the panels before the first load', () => {
    const html = render({ panels: null })
    expect(html).toContain('No data yet')
    expect(html).not.toContain('n = 5')
  })

  it('never shows a zero record when the ghost stats are missing', () => {
    const html = render({ panels: { ...PANELS, stats: null } })
    expect(html).not.toContain('0-0-0')
    expect(html).toContain('No data yet')
  })
})
