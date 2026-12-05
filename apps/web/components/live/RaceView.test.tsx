import { moveBps } from '@ghost/protocol/score'
import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { Round, RoundState } from '../../lib/api.types'
import { movePoints, pricePoints } from './math'
import { RaceView } from './RaceView'
import type { LiveView } from './race'

const FROM = Date.parse('2026-12-05T10:50:00Z')
const TO = Date.parse('2026-12-05T10:55:00Z')

function round(state: RoundState): Round {
  return {
    id: 'r-2026-12-05T10:50Z',
    state,
    opensAt: '2026-12-05T10:50:00Z',
    closesAt: '2026-12-05T10:55:00Z',
    commit: null,
    openQuote: { price: '1000', quoteId: 'q', ref: { topicId: '0.0.1', sequence: 1, consensusTimestamp: '1.0', url: '' } },
    closeQuote: null,
    picks: [],
    reveal: null,
    result: null,
    swap: null,
  }
}

function view(state: RoundState, close: string, choice: LiveView['choice'] = null): LiveView {
  const samples = [{ ts: '2026-12-05T10:51:00Z', price: close }]
  return {
    round: round(state),
    price: pricePoints(samples, FROM, TO),
    move: movePoints('1000', samples, FROM, TO),
    choice,
  }
}

describe('RaceView move', () => {
  it('shows the protocol move in bps', () => {
    const html = renderToString(<RaceView view={view('racing', '1012.5')} nowMs={null} error={null} />)
    expect(html).toContain(`+${moveBps('1000', '1012.5')} bps`)
  })

  it('shows a negative protocol move with its sign', () => {
    const html = renderToString(<RaceView view={view('racing', '990')} nowMs={null} error={null} />)
    expect(html).toContain(`${moveBps('1000', '990')} bps`)
  })

  it('renders a move the protocol reports as flat as FLAT', () => {
    expect(moveBps('1000', '1000.2')).toBe(2)
    const html = renderToString(<RaceView view={view('racing', '1000.2')} nowMs={null} error={null} />)
    expect(html).toContain('FLAT')
    expect(html).not.toContain(' bps')
  })
})

describe('RaceView states', () => {
  it('counts the time left while racing', () => {
    const nowMs = Date.parse('2026-12-05T10:53:55Z')
    const html = renderToString(<RaceView view={view('racing', '1001')} nowMs={nowMs} error={null} />)
    expect(html).toContain('1:05')
  })

  it('counts the time left during entry', () => {
    const nowMs = Date.parse('2026-12-05T10:53:55Z')
    const html = renderToString(<RaceView view={view('entry', '1001')} nowMs={nowMs} error={null} />)
    expect(html).toContain('1:05')
    expect(html).not.toContain('The race has not started.')
  })

  it('shows waiting for the reveal when closed', () => {
    const html = renderToString(<RaceView view={view('closed', '1001')} nowMs={null} error={null} />)
    expect(html).toContain('Waiting for the reveal')
  })

  it('shows the error message and hint', () => {
    const html = renderToString(
      <RaceView view={null} nowMs={null} error={{ message: 'Could not reach the API.', hint: 'Try again.' }} />,
    )
    expect(html).toContain('Could not reach the API.')
    expect(html).toContain('Try again.')
  })
})

describe('RaceView reveal leak', () => {
  it('renders no ghost direction or plan while reveal is null', () => {
    const html = renderToString(<RaceView view={view('racing', '1001', 'UP')} nowMs={null} error={null} />)
    expect(html).not.toContain('ghostDir')
    expect(html).not.toContain('plan')
  })
})

describe('RaceView desktop layout', () => {
  it('shows the sample size beside the current move', () => {
    const html = renderToString(<RaceView view={view('racing', '1012.5')} nowMs={null} error={null} />)
    expect(html).toContain('n = 1')
  })

  it('shows n = 0 and no move when the window is empty', () => {
    const empty = { ...view('racing', '1001'), move: [], price: [] }
    const html = renderToString(<RaceView view={empty} nowMs={null} error={null} />)
    expect(html).toContain('n = 0')
    expect(html).toContain('No prices yet')
  })

  it('names the pick and keeps the ghost hidden', () => {
    const html = renderToString(<RaceView view={view('racing', '1012.5', 'DOWN')} nowMs={null} error={null} />)
    expect(html).toContain('Your pick: DOWN')
    expect(html).toContain('Ghost hidden')
    expect(html).not.toContain('Ghost:')
  })

  it('tells the player the race is live without showing the ghost line', () => {
    const html = renderToString(<RaceView view={view('racing', '1001')} nowMs={null} error={null} />)
    expect(html).toContain('The race is live.')
    expect(html).not.toContain('Waiting for the reveal')
  })
})
