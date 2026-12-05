import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SealedCard } from './SealedCard'

const COMMIT = { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: 'https://hashscan.io/testnet/topic/0.0.1' }

describe('SealedCard', () => {
  it('shows the commit link and the countdown, never the claim', () => {
    const html = renderToString(<SealedCard deadline="2026-12-06T10:07:31Z" commit={COMMIT} />)
    expect(html).toContain(COMMIT.url)
    expect(html).toContain('Commit on HCS')
    expect(html).toContain('--:--')
    expect(html).not.toContain('ETH/USD')
    expect(html).not.toContain('3400')
    expect(html).not.toContain('Called it')
  })
})

describe('SealedCard layout', () => {
  it('shows the copy-link button under the commit link', () => {
    const html = renderToString(<SealedCard deadline="2026-12-06T10:07:31Z" commit={COMMIT} />)
    expect(html).toContain('Copy link')
    expect(html.indexOf('Commit on HCS')).toBeLessThan(html.indexOf('Copy link'))
  })
})
