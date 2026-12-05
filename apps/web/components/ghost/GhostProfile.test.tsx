import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { mockGhostStats } from '../../lib/mock'
import { GhostProfile } from './GhostProfile'
import type { GhostStats } from '../../lib/api.types'
import type { GhostIdentity, GhostRecord } from '../../lib/ens'

const ENV: GhostIdentity = {
  name: '',
  source: 'env',
  error: 'Sepolia RPC not set; ENS not resolved',
  address: null,
  accountId: null,
  topics: null,
  endpoints: { x402: null },
  context: null,
  record: null,
}
const ENS_RECORD: GhostRecord = { w: 3, l: 1, t: 0, n: 4, brier: 0.2, fortuneHit: '1/2', updated: '2026-12-05T11:00:00Z' }
const ENS: GhostIdentity = { ...ENV, name: 'ghost.example.eth', source: 'ens', error: null, record: ENS_RECORD }

// The API sends updated null before any ok round; api.types still types it as a string.
function apiStats(record: unknown): GhostStats {
  return { ...mockGhostStats(), record } as GhostStats
}

describe('GhostProfile', () => {
  it('falls back to API stats with a label and the env error', () => {
    const html = renderToString(<GhostProfile name="" identity={ENV} stats={mockGhostStats()} />)

    expect(html).toContain('Showing API stats; ENS record not available.')
    expect(html).toContain('Sepolia RPC not set; ENS not resolved')
    expect(html).toContain('n = 5 rounds')
  })

  it('falls back to API stats when the ENS identity has no record', () => {
    const html = renderToString(<GhostProfile name="ghost.example.eth" identity={{ ...ENS, record: null }} stats={mockGhostStats()} />)

    expect(html).toContain('Showing API stats; ENS record not available.')
    expect(html).toContain('n = 5 rounds')
  })

  it('marks every external link as opening in a new tab', () => {
    const html = renderToString(
      <GhostProfile name="ghost.example.eth" identity={{ ...ENS, accountId: '0.0.99999', topics: { commits: '0.0.1', rounds: '0.0.2', ledger: '0.0.3' } }} stats={mockGhostStats()} />,
    )
    const external = html.split('<a ').slice(1).filter((chunk) => chunk.includes('target="_blank"'))

    expect(external.length).toBeGreaterThanOrEqual(5)
    for (const chunk of external) {
      expect(chunk).toContain('rel="noopener noreferrer"')
      expect(chunk.slice(0, chunk.indexOf('</a>'))).toContain('(opens in a new tab)')
      expect(chunk).toContain('min-h-11')
    }
  })

  it('links the ENS account id in preference to the API ghost account', () => {
    const stats = mockGhostStats()
    const html = renderToString(
      <GhostProfile name="ghost.example.eth" identity={{ ...ENS, accountId: '0.0.99999' }} stats={stats} />,
    )

    expect(html).toContain('0.0.99999')
    expect(html).not.toContain(stats.ghostAccount)
  })

  it('shows "No rounds yet." for the API zero-round record with updated null', () => {
    const html = renderToString(
      <GhostProfile name="" identity={ENV} stats={apiStats({ w: 0, l: 0, t: 0, n: 0, brier: null, fortuneHit: '0/0', updated: null })} />,
    )

    expect(html).toContain('No rounds yet.')
    expect(html).not.toContain('did not answer')
    expect(html).not.toContain('Brier score')
  })

  it('shows No data yet for fortune hit when no fortune rounds were scored', () => {
    const html = renderToString(
      <GhostProfile name="" identity={ENV} stats={apiStats({ w: 2, l: 2, t: 1, n: 5, brier: 0.234, fortuneHit: '0/0', updated: null })} />,
    )

    expect(html).not.toContain('0/0')
    expect(html).toContain('No data yet')
  })

  it('shows the W/L/T record when n > 0 and the API sends updated null', () => {
    const html = renderToString(
      <GhostProfile name="" identity={ENV} stats={apiStats({ w: 2, l: 2, t: 1, n: 5, brier: 0.234, fortuneHit: '7/11', updated: null })} />,
    )

    expect(html).toContain('2 W · 2 L · 1 T')
    expect(html).not.toContain('did not answer')
  })

  it('does not render an API record that breaks the rules and says so', () => {
    const html = renderToString(
      <GhostProfile name="" identity={ENV} stats={apiStats({ w: 2, l: 2, t: 1, n: 99, brier: 0.234, fortuneHit: '7/11', updated: null })} />,
    )

    expect(html).toContain('The record is invalid; no record shown.')
    expect(html).not.toContain('did not answer')
    expect(html).not.toContain('n = 99 rounds')
    expect(html).not.toContain('2 W')
  })

  it('says the API did not answer only when there are no stats', () => {
    const html = renderToString(<GhostProfile name="" identity={ENV} stats={null} />)

    expect(html).toContain('The API did not answer.')
  })

  it('shows the ENS record and flags when the API differs', () => {
    const html = renderToString(<GhostProfile name="ghost.example.eth" identity={ENS} stats={mockGhostStats()} />)

    expect(html).toContain('n = 4 rounds')
    expect(html).toContain('The ENS record differs from the API stats; API updated 2026-12-05T10:45:00Z')
    expect(html).not.toContain('Showing API stats')
  })

  it('falls back to API stats when the ENS record breaks the rules', () => {
    const bad = { ...ENS_RECORD, n: 99 }
    const html = renderToString(<GhostProfile name="ghost.example.eth" identity={{ ...ENS, record: bad }} stats={mockGhostStats()} />)

    expect(html).toContain('Showing API stats; ENS record not available.')
    expect(html).not.toContain('n = 99 rounds')
    expect(html).not.toContain('3 W')
  })

  it('renders "No data yet" with n for a null brier and a null calibration bin', () => {
    const stats = mockGhostStats()
    stats.record = { ...stats.record, brier: null }
    const html = renderToString(<GhostProfile name="" identity={ENV} stats={stats} />)

    expect(html).toContain('No data yet')
    expect(html).toContain('n = 0 rounds')
  })

  it('shows the small-sample note under 30 rounds', () => {
    const html = renderToString(<GhostProfile name="" identity={ENV} stats={mockGhostStats()} />)

    expect(html).toContain('Under 30 rounds proves nothing about long-run skill.')
  })
})
