// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { RoundPortrait, sparkline } from './RoundPortrait'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const samples = [
  { ts: '2026-12-05T00:00:00Z', price: '100' },
  { ts: '2026-12-05T00:01:00Z', price: '110' },
  { ts: '2026-12-05T00:02:00Z', price: '105' },
]

describe('RoundPortrait', () => {
  it('shows the move, verdict and both links with a chart text alternative', () => {
    act(() =>
      root.render(
        <RoundPortrait id="r-42" move="UP 42 bps" verdict="Ghost wins" samples={samples} verifyHref="/verify/r-42" replayHref="/replay/r-42" />,
      ),
    )
    expect(host.textContent).toContain('ghost UP 42 bps · Ghost wins')
    const chart = host.querySelector('svg')
    expect(chart?.getAttribute('role')).toBe('img')
    expect(chart?.getAttribute('aria-label')).toContain('3 samples')
    const verify = host.querySelector('a[href="/verify/r-42"]')
    expect(verify?.textContent).toBe('Verify r-42')
    expect(host.querySelector('a[href="/replay/r-42"]')?.textContent).toBe('Replay r-42')
  })

  it('shows No data yet and sealed when there is no chart data or result', () => {
    act(() => root.render(<RoundPortrait id="r-7" samples={[]} />))
    expect(host.textContent).toContain('No data yet')
    expect(host.textContent).toContain('ghost sealed · no result yet')
    expect(host.querySelector('svg')).toBeNull()
    expect(host.querySelector('a')).toBeNull()
  })
})

describe('sparkline', () => {
  it('returns null for fewer than two usable prices', () => {
    expect(sparkline([{ ts: 'x', price: 'nope' }, { ts: 'y', price: '1' }])).toBeNull()
  })

  it('draws a path through every finite price', () => {
    const line = sparkline(samples)
    expect(line?.count).toBe(3)
    expect(line?.d.startsWith('M0.0 ')).toBe(true)
    expect(line?.d.split('L')).toHaveLength(3)
  })
})
