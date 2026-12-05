import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Fortune } from '../../lib/api.types'
import { RevealedCard } from './RevealedCard'

const DEADLINE = '2026-12-06T10:07:31Z'
const CLAIM = 'ETH/USD closes below 3400 at the deadline'
const COMMIT = { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: 'https://hashscan.io/testnet/topic/0.0.1' }
const REVEAL = {
  plan: { asset: 'ETH', cmp: 'lt' as const, threshold: '3400.00', deadline: DEADLINE, text: CLAIM },
  salt: 'abc',
  ref: COMMIT,
}

function fortune(hit: boolean): Fortune {
  return {
    id: 'f-1a2b3c4d',
    state: 'revealed',
    deadline: DEADLINE,
    commit: COMMIT,
    reveal: REVEAL,
    outcome: { hit, price: '3380.12', closeQuote: { price: '3380.12', quoteId: 'q', ref: COMMIT }, ref: COMMIT },
  }
}

describe('RevealedCard', () => {
  it('shows the claim, the call and the reveal link', () => {
    const html = renderToString(<RevealedCard fortune={fortune(true)} />)
    expect(html).toContain(CLAIM)
    expect(html).toContain('Called it')
    expect(html).toContain('Reveal on HCS')
    expect(html).toContain('3380.12')
  })

  it('says Wrong when the call missed', () => {
    const html = renderToString(<RevealedCard fortune={fortune(false)} />)
    expect(html).toContain('Wrong')
    expect(html).not.toContain('Called it')
  })

  it('shows no verdict when the reveal has no scored outcome', () => {
    for (const outcome of [null, { ...fortune(true).outcome!, hit: null as unknown as boolean, price: null as unknown as string }]) {
      const html = renderToString(<RevealedCard fortune={{ ...fortune(true), outcome }} />)
      expect(html).toContain(CLAIM)
      expect(html).toContain('Revealed, no result yet')
      expect(html).toContain('Reveal on HCS')
      expect(html).not.toContain('Called it')
      expect(html).not.toContain('Wrong')
      expect(html).not.toContain('No reveal in time')
      expect(html).not.toContain('Close')
    }
  })

  it('says there was no reveal for a void fortune', () => {
    const html = renderToString(<RevealedCard fortune={{ ...fortune(true), state: 'void', reveal: null, outcome: null }} />)
    expect(html).toContain('No reveal in time')
    expect(html).not.toContain(CLAIM)
  })
})

describe('RevealedCard layout', () => {
  it('uses a real copy-link button', () => {
    const html = renderToString(<RevealedCard fortune={fortune(true)} />)
    expect(html).toContain('<button')
    expect(html).toContain('Copy link')
  })

  it('shows a large verdict heading in the win colour when called it', () => {
    const html = renderToString(<RevealedCard fortune={fortune(true)} />)
    expect(html).toMatch(/<h1 class="text-display-lg text-win">Called it<\/h1>/)
  })
})
