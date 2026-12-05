import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Round, RoundPick } from '../../lib/api.types'
import { RevealCard } from './RevealCard'
import { refundLink } from './txlink'

const REF = { topicId: '0.0.7001', sequence: 1, consensusTimestamp: '1764929500.000000000', url: 'u' }
const ME = '0.0.123456'
const NOW = Date.parse('2026-12-05T10:12:00Z')
const REFUND = '0.0.123456@1764929500.000000000'
const SWAP_HASH = `0x${'ab'.repeat(32)}`

function pick(over: Partial<RoundPick> = {}): RoundPick {
  return { player: ME, choice: 'UP', paymentTx: '0.0.123456@1764929110.000000000', ref: REF, outcome: 'player_beats_ghost', refundTx: null, ...over }
}

function round(over: Partial<Round> = {}): Round {
  return {
    id: 'r-2026-12-05T10:05Z',
    state: 'revealed',
    opensAt: '2026-12-05T10:05:00Z',
    closesAt: '2026-12-05T10:10:00Z',
    commit: REF,
    openQuote: null,
    closeQuote: null,
    picks: [pick()],
    reveal: { plan: { dir: 'DOWN', pUp: 0.38, sizeUsd: 5, maxSlipBps: 50 }, salt: 's', ref: REF },
    result: { status: 'ok', moveBps: -12, flat: false, ghostDir: 'DOWN', ghostCorrect: true, brier: 0.14, ref: REF },
    swap: { tx: null, error: 'quote_unavailable' },
    ...over,
  }
}

function render(r: Round) {
  return renderToString(<RevealCard round={r} accountId={ME} nowMs={NOW} />)
}

describe('RevealCard', () => {
  it('shows settling and no transaction text before the refund is confirmed', () => {
    const html = render(round())
    expect(html).toContain('settling')
    expect(html).not.toContain('0.0.')
    expect(html).not.toContain('Refunded')
  })

  it('shows settling for a void round with no refund yet', () => {
    const html = render(
      round({ result: { status: 'void', reason: 'quote_unavailable', ref: REF }, picks: [pick({ outcome: 'void' })] }),
    )
    expect(html).toContain('Round void: the price quote was unavailable.')
    expect(html).toContain('settling')
    expect(html).not.toContain('0.0.')
  })

  it('shows Refunded and the HashScan link once refundTx is set on a void round', () => {
    const html = render(
      round({
        result: { status: 'void', reason: 'quote_unavailable', ref: REF },
        picks: [pick({ outcome: 'void', refundTx: REFUND })],
      }),
    )
    expect(html).toContain('Refunded')
    expect(html).not.toContain('settling')
    expect(html).toContain('https://hashscan.io/testnet/transaction/0.0.123456-1764929500-000000000')
  })

  it('shows the headline and the Verify link', () => {
    const html = render(round({ picks: [pick({ outcome: 'player_beats_ghost', refundTx: REFUND })] }))
    expect(html).toContain('Ghost: DOWN. You: UP. You beat the ghost!')
    expect(html).toContain('href="/verify/r-2026-12-05T10:05Z"')
  })

  it('shows Execution skipped with the swap error', () => {
    expect(render(round())).toContain('Execution skipped: quote_unavailable')
  })

  it('links a confirmed swap on Sepolia', () => {
    const html = render(round({ swap: { tx: SWAP_HASH, error: null } }))
    expect(html).toContain(`https://sepolia.etherscan.io/tx/${SWAP_HASH}`)
    expect(html).not.toContain('Execution skipped')
  })

  it('says scoring, not overdue, when the reveal landed but the result is late', () => {
    const html = renderToString(
      <RevealCard round={round({ result: null })} accountId={ME} nowMs={Date.parse('2026-12-05T10:30:00Z')} />,
    )
    expect(html).toContain('Scoring the round.')
    expect(html).not.toContain('overdue')
    expect(html).not.toContain('pending')
  })

  it('shows no swap line before the reveal exists', () => {
    const html = render(round({ reveal: null, result: null, swap: null }))
    expect(html).toContain('Ghost reveal pending.')
    expect(html).not.toContain('Execution skipped')
  })

  it('drops a malformed refund ID to text with no link', () => {
    expect(refundLink('0.0.G-1764929500')).toBeNull()
    const html = render(round({ picks: [pick({ outcome: 'player_beats_ghost', refundTx: 'javascript:alert(1)' })] }))
    expect(html).toContain('Refunded')
    expect(html).not.toContain('javascript:')
  })
})

describe('RevealCard result layout', () => {
  it('renders a 64-character salt in full and lets it wrap', () => {
    const salt = 'cd'.repeat(32)
    const html = render(round({ reveal: { plan: { dir: 'UP', pUp: 0.5, sizeUsd: 5, maxSlipBps: 50 }, salt, ref: REF } }))
    expect(html).toContain(salt)
    expect(html).toMatch(/<dd class="[^"]*break-all[^"]*">[^<]*cdcd/)
    expect(html).not.toMatch(/<dd class="[^"]*truncate/)
  })

  it('shows the ghost plan and salt once revealed', () => {
    const html = render(round())
    expect(html).toContain('Ghost plan and salt')
    expect(html).toContain('DOWN')
    expect(html).toContain('50 bps')
  })

  it('hides the plan and salt before the reveal exists', () => {
    const html = render(round({ reveal: null, result: null, swap: null }))
    expect(html).not.toContain('Ghost plan and salt')
  })

  it('labels a scored move Verified and a skipped swap Swap skipped', () => {
    const html = render(round())
    expect(html).toContain('Verified')
    expect(html).toContain('Swap skipped')
  })

  it('labels the move Not measured while no scored result exists', () => {
    const html = render(round({ result: null }))
    expect(html).toContain('Not measured')
    expect(html).not.toContain('Verified')
  })

  it('links Verify and Replay the round', () => {
    const html = render(round())
    expect(html).toContain('href="/verify/r-2026-12-05T10:05Z"')
    expect(html).toContain('href="/replay/r-2026-12-05T10:05Z"')
  })

  it('shows the signed move in bps', () => {
    expect(render(round())).toContain('-12 bps')
  })
})
