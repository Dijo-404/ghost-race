import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Fortune } from '../../lib/api.types'
import { FortuneCard } from './FortuneCard'

const DEADLINE = '2026-12-06T10:07:31Z'
const CLAIM = 'ETH/USD closes below 3400 at the deadline'
const COMMIT = { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: 'https://hashscan.io/testnet/topic/0.0.1' }

function fortune(over: Partial<Fortune>): Fortune {
  return { id: 'f-1a2b3c4d', state: 'sealed', deadline: DEADLINE, commit: COMMIT, reveal: null, outcome: null, ...over }
}

const REVEAL = {
  plan: { asset: 'ETH', cmp: 'lt' as const, threshold: '3400.00', deadline: DEADLINE, text: CLAIM },
  salt: 'abc',
  ref: COMMIT,
}
const OUTCOME = { hit: true, price: '3380.12', closeQuote: { price: '3380.12', quoteId: 'q', ref: COMMIT }, ref: COMMIT }

describe('FortuneCard', () => {
  it('never shows the claim before the reveal', () => {
    const sealed = renderToString(<FortuneCard fortune={fortune({ reveal: REVEAL })} stage="sealed" nowMs={Date.parse(DEADLINE) - 60_000} />)
    expect(sealed).not.toContain(CLAIM)
    expect(sealed).not.toContain('3380.12')
    const cracking = renderToString(<FortuneCard fortune={fortune({ state: 'sealed' })} stage="cracking" nowMs={null} />)
    expect(cracking).not.toContain(CLAIM)
  })

  it('shows the claim and the close against the threshold after the reveal', () => {
    const html = renderToString(
      <FortuneCard fortune={fortune({ state: 'revealed', reveal: REVEAL, outcome: OUTCOME })} stage="called_it" nowMs={null} />,
    )
    expect(html).toContain(CLAIM)
    expect(html).toContain('3380.12')
    expect(html).toContain('3400.00')
  })

  it('plays the crack before the result line on first render', () => {
    const html = renderToString(
      <FortuneCard fortune={fortune({ state: 'revealed', reveal: REVEAL, outcome: OUTCOME })} stage="called_it" nowMs={null} />,
    )
    expect(html).toContain('Cracking open')
    expect(html).not.toContain('>Called it<')
    expect(html).toContain('motion-safe:animate-[ghost-crack_600ms_ease-out]')
  })

  it('shows hours on the countdown when the deadline is a day away', () => {
    const html = renderToString(
      <FortuneCard fortune={fortune({})} stage="sealed" nowMs={Date.parse(DEADLINE) - 24 * 60 * 60 * 1000} />,
    )
    expect(html).toContain('24:00:00')
  })

  it('renders the countdown and the verify link while sealed', () => {
    const html = renderToString(<FortuneCard fortune={fortune({})} stage="sealed" nowMs={Date.parse(DEADLINE) - 90_000} />)
    expect(html).toContain('1:30')
    expect(html).toContain('href="/verify/f-1a2b3c4d"')
    expect(html).toContain('href="https://hashscan.io/testnet/topic/0.0.1"')
  })

  it('does not link a commit URL that is not https', () => {
    const html = renderToString(
      <FortuneCard fortune={fortune({ commit: { ...COMMIT, url: 'javascript:alert(1)' } })} stage="sealed" nowMs={null} />,
    )
    expect(html).not.toContain('javascript:')
  })

  it('shows the void message without a claim', () => {
    const html = renderToString(<FortuneCard fortune={fortune({ state: 'void' })} stage="void" nowMs={null} />)
    expect(html).toContain('The ghost loses this one.')
  })
})

describe('FortuneCard stages', () => {
  it('shows the wrong line after a miss', () => {
    const html = renderToString(
      <FortuneCard fortune={fortune({ state: 'revealed', reveal: REVEAL, outcome: { ...OUTCOME, hit: false } })} stage="wrong" nowMs={null} />,
    )
    expect(html).toContain('Cracking open')
    expect(html).not.toContain('>Wrong<')
    expect(html).toContain(CLAIM)
  })

  it('keeps the commit and verify links on the right-hand column', () => {
    const html = renderToString(<FortuneCard fortune={fortune({})} stage="sealed" nowMs={null} />)
    expect(html.indexOf('Verify this fortune')).toBeGreaterThan(html.indexOf('Time to deadline'))
  })
})
