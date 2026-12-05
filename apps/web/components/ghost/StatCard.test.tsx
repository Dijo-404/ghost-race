import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { StatCard } from './StatCard'

describe('StatCard', () => {
  it('shows the value and its n in rounds', () => {
    const html = renderToString(<dl><StatCard label="Brier" value="0.231" n={24} /></dl>)

    expect(html).toContain('0.231')
    expect(html).toContain('n = 24 rounds')
  })

  it('shows "No data yet" with its n when the value is null', () => {
    const html = renderToString(<dl><StatCard label="Brier" value={null} n={24} /></dl>)

    expect(html).toContain('No data yet')
    expect(html).toContain('n = 24 rounds')
  })
})
