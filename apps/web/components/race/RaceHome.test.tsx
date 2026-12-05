import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { CurrentRound } from '../../lib/api.types'
import { RaceHome, type PickView } from './RaceHome'

const NOW = Date.parse('2026-12-05T10:55:12Z')
const COMMIT = {
  topicId: '0.0.7001',
  sequence: 1055,
  consensusTimestamp: `${NOW / 1000 - 72}.000000000`,
  url: 'https://hashscan.io/testnet/topic/0.0.7001?s=1055',
}

function round(over: Partial<CurrentRound>): CurrentRound {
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

const IDLE: PickView = { status: 'idle' }

function render(over: { round?: CurrentRound | null; pick?: PickView; nowMs?: number | null } = {}) {
  return renderToString(
    <RaceHome
      round={over.round === undefined ? round({}) : over.round}
      samples={null}
      nowMs={over.nowMs === undefined ? NOW : over.nowMs}
      error={null}
      pick={over.pick ?? IDLE}
      onPick={() => {}}
      onSit={() => {}}
    />,
  )
}

// Matches the disabled="" attribute, not the always-present disabled: class variant.
function isDisabled(html: string, label: string): boolean {
  return new RegExp(`<button[^>]* disabled=""[^>]*>${label}</button>`).test(html)
}

function isEnabled(html: string, label: string): boolean {
  return new RegExp(`<button(?:(?! disabled="")[^>])*>${label}</button>`).test(html)
}

describe('RaceHome targets', () => {
  it('enables UP and DOWN in entry and keeps SIT as a link to /live', () => {
    const html = render()
    expect(isEnabled(html, 'UP')).toBe(true)
    expect(isEnabled(html, 'DOWN')).toBe(true)
    expect(html).toContain('href="/live"')
    expect(html).toContain('>SIT<')
  })

  it.each(['sealed', 'racing', 'closed', 'revealed', 'void'] as const)('disables UP and DOWN in %s with a reason', (state) => {
    const html = render({ round: round({ state }) })
    expect(isDisabled(html, 'UP')).toBe(true)
    expect(isDisabled(html, 'DOWN')).toBe(true)
    expect(html).toMatch(/Entry is closed|Picks open|Waiting for the reveal|settled|void/)
  })

  it('disables targets while a pick is in flight or sent', () => {
    expect(isDisabled(render({ pick: { status: 'sending' } }), 'UP')).toBe(true)
    const sent = render({ pick: { status: 'sent' } })
    expect(isDisabled(sent, 'DOWN')).toBe(true)
    expect(sent).toContain('Pick received, settling.')
    expect(sent).not.toContain('paymentTx')
  })

  it('shows the failed pick message and hint in plain words', () => {
    const html = render({ pick: { status: 'failed', message: 'The entry window is closed.', hint: 'Wait for the next round.' } })
    expect(html).toContain('The entry window is closed.')
    expect(html).toContain('Wait for the next round.')
  })

  it('keeps UP and DOWN disabled after HBAR left the wallet', () => {
    const html = render({
      pick: { status: 'failed', message: 'The payment was sent but the API could not confirm it.', hint: 'Do not pay again.', paid: true },
    })
    expect(isDisabled(html, 'UP')).toBe(true)
    expect(isDisabled(html, 'DOWN')).toBe(true)
    expect(html).toContain('Do not pay again.')
  })

  it('links to onboarding when no wallet is connected', () => {
    const html = render({ pick: { status: 'failed', message: 'No player account.', hint: 'Connect a wallet, then pick again.', needsWallet: true } })
    expect(html).toContain('href="/onboarding"')
    expect(isEnabled(html, 'UP')).toBe(true)
  })

  it('shows the payment step while a paid pick is in progress', () => {
    const html = render({ pick: { status: 'sending', message: 'Confirm the payment in HashPack.' } })
    expect(html).toContain('Confirm the payment in HashPack.')
    expect(html).not.toContain('Sending your pick.')
  })

  it('shows the loading text before the first round arrives', () => {
    const html = render({ round: null, nowMs: null })
    expect(html).toContain('Loading the round.')
    expect(html).not.toContain('>UP<')
  })
})

describe('RaceHome countdown, badge and fee', () => {
  it('counts down to the entry close in entry', () => {
    // 10:55:12 server time, entry closes at 10:56:00: 48 s left.
    expect(render()).toContain('00:48')
  })

  it('shows the sealed age against server time with a link to the commit', () => {
    const html = render()
    expect(html).toContain('Ghost sealed 1:12 ago')
    expect(html).toContain(`href="${COMMIT.url}"`)
  })

  it('shows Ghost sealing with no link while the commit is missing', () => {
    const html = render({ round: round({ state: 'sealed', commit: null }) })
    expect(html).toContain('Ghost sealing')
    expect(html).not.toContain('hashscan.io')
  })

  it('does not link a commit URL that is not https', () => {
    const html = render({ round: round({ commit: { ...COMMIT, url: 'javascript:alert(1)' } }) })
    expect(html).not.toContain('javascript:')
    expect(html).toContain('Ghost sealed 1:12 ago')
  })

  it('shows the entry fee in HBAR', () => {
    expect(render()).toContain('Entry fee 0.5 HBAR')
  })
})

describe('RaceHome layout', () => {
  it('titles the card and gives the chart a text alternative', () => {
    const html = render()
    expect(html).toContain('Current round')
    expect(html).toContain('No price samples yet.')
  })

  it('says the opening price is not quoted yet rather than showing a blank', () => {
    expect(render()).toContain('Opening price not yet quoted')
  })

  it('states the quoted opening price with the sample count', () => {
    const html = render({ round: round({ openQuote: { price: '61234.5', quoteId: 'q', ref: COMMIT } }) })
    expect(html).toContain('Opening price 61234.5 USDC')
    expect(html).toContain('Opening price 61234.5 USDC. 0 price samples in the last hour.')
  })
})
