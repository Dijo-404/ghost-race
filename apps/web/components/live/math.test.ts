import { moveBps } from '@ghost/protocol/score'
import { describe, expect, it } from 'vitest'
import { movePoints, moveText, playerLine, shouldPoll, timeLeft } from './math'

describe('playerLine', () => {
  const points = [
    { t: 1, v: 5 },
    { t: 2, v: -3 },
  ]

  it('keeps the move for UP', () => {
    expect(playerLine(points, 'UP')).toEqual(points)
  })

  it('inverts the move for DOWN', () => {
    expect(playerLine(points, 'DOWN')).toEqual([
      { t: 1, v: -5 },
      { t: 2, v: 3 },
    ])
  })
})

describe('timeLeft', () => {
  it('counts down to the close', () => {
    expect(timeLeft(10_000, 4_000)).toBe(6_000)
  })

  it('clamps at zero after the close', () => {
    expect(timeLeft(10_000, 12_500)).toBe(0)
  })
})

describe('shouldPoll', () => {
  it('polls while racing or closed', () => {
    expect(shouldPoll('racing')).toBe(true)
    expect(shouldPoll('closed')).toBe(true)
  })

  it('stops for revealed, void and sealed', () => {
    expect(shouldPoll('revealed')).toBe(false)
    expect(shouldPoll('void')).toBe(false)
    expect(shouldPoll('sealed')).toBe(false)
  })

  it('polls during entry so the screen moves on to racing', () => {
    expect(shouldPoll('entry')).toBe(true)
  })
})

describe('movePoints', () => {
  const open = '3412.55'
  const samples = [
    { ts: '2026-12-05T10:49:30Z', price: '3400.00' },
    { ts: '2026-12-05T10:50:15Z', price: '3419.3751' },
    { ts: '2026-12-05T10:51:00Z', price: '3401.1' },
    { ts: '2026-12-05T10:55:30Z', price: '3500.0' },
  ]
  const from = Date.parse('2026-12-05T10:50:00Z')
  const to = Date.parse('2026-12-05T10:55:00Z')

  it('uses the protocol move for each sample inside the round', () => {
    const series = movePoints(open, samples, from, to)
    expect(series).toEqual([
      { t: Date.parse('2026-12-05T10:50:15Z'), v: moveBps(open, '3419.3751') },
      { t: Date.parse('2026-12-05T10:51:00Z'), v: moveBps(open, '3401.1') },
    ])
  })

  it('drops samples after the close', () => {
    const series = movePoints(open, samples, from, to)
    expect(series.some((p) => p.t > to)).toBe(false)
  })

  it('keeps the protocol flat move exact', () => {
    const series = movePoints('1000', [{ ts: '2026-12-05T10:50:15Z', price: '1000.2' }], from, to)
    expect(series).toEqual([{ t: Date.parse('2026-12-05T10:50:15Z'), v: moveBps('1000', '1000.2') }])
  })
})

describe('moveText', () => {
  it('renders a move the protocol reports as flat as FLAT', () => {
    expect(moveText(moveBps('1000', '1000.3'))).toBe('FLAT')
    expect(moveText(moveBps('1000', '999.7'))).toBe('FLAT')
  })

  it('renders a move just outside the flat band with its sign', () => {
    expect(moveText(moveBps('1000', '1000.4'))).toBe('+4 bps')
    expect(moveText(moveBps('1000', '999.6'))).toBe('-4 bps')
  })
})
