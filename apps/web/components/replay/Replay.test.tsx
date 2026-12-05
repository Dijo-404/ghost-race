import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { HcsRef } from '@/lib/api.types'
import { Replay } from './Replay'
import type { ReplayInput } from './timeline'

const ref = (ts: string, seq: number): HcsRef => ({
  topicId: '0.0.2',
  sequence: seq,
  consensusTimestamp: ts,
  url: 'https://hashscan.io/testnet/topic/0.0.2',
})

const ONE_ETH = '1000000000000000000'
const race: ReplayInput = {
  commit: ref('1000.000000000', 1),
  openQuote: { amountIn: ONE_ETH, amountOut: '3412550000', ref: ref('1010.000000000', 2) },
  closeQuote: { amountIn: ONE_ETH, amountOut: '3408400000', ref: ref('1300.000000000', 5) },
  picks: [ref('1020.500000000', 3)],
  reveal: ref('1310.000000000', 6),
  result: { status: 'ok', ghostDir: 'DOWN', ref: ref('1320.000000000', 7) },
}

describe('Replay', () => {
  it('puts the timeline in its own labelled panel beside the stage', () => {
    const html = renderToString(<Replay input={race} />)

    expect(html).toContain('>Timeline<')
    expect(html).toContain('Ghost direction sealed, hidden')
  })

  it('gives the race line a text alternative with both quotes', () => {
    const html = renderToString(<Replay input={race} />)

    expect(html).toContain('Open quote 3412.55, close quote 3408.4.')
    expect(html).toContain('aria-label="Race line"')
  })

  it('shows no race line text when the round has no price path', () => {
    const html = renderToString(<Replay input={{ ...race, closeQuote: null }} />)

    expect(html).toContain('No price path for this round.')
    expect(html).not.toContain('aria-label="Race line"')
    expect(html).not.toContain('close quote')
  })
})
