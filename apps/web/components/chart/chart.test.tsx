import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CalibrationChart } from './CalibrationChart'
import { PriceChart, chartSummary, yAxisSize } from './PriceChart'

describe('PriceChart server render', () => {
  it('shows "No prices yet" for an empty price series', () => {
    const html = renderToString(<PriceChart price={[]} ariaLabel="price" />)

    expect(html).toContain('No prices yet')
  })

  it('shows "Ghost hidden" when the ghost is hidden', () => {
    const html = renderToString(
      <PriceChart price={[{ t: 1000, v: 64000 }]} ghost="hidden" unit="bps" ariaLabel="race" />,
    )

    expect(html).toContain('Ghost hidden')
  })
})

describe('PriceChart y axis width', () => {
  const u = {
    ctx: {
      font: '',
      save() {},
      restore() {},
      measureText: (s: string) => ({ width: s.length * 7 }),
    },
  } as unknown as Parameters<typeof yAxisSize>[0]

  it('fits the longest label, including a minus sign and thousands separators', () => {
    expect(yAxisSize(u, ['-2 bps', '4 bps'])).toBe(6 * 7 + 16)
    expect(yAxisSize(u, ['$64,000'])).toBe(7 * 7 + 16)
  })

  it('is wider than uPlot default 50 px for a price label', () => {
    expect(yAxisSize(u, ['$4,060'])).toBeGreaterThan(50)
  })

  it('reserves only the tick gap when there are no labels', () => {
    expect(yAxisSize(u, null)).toBe(16)
  })
})

describe('chartSummary', () => {
  const points = [
    { t: 2000, v: 64100 },
    { t: 1000, v: 64000 },
  ]

  it('names the price line with its point count and last value', () => {
    expect(chartSummary(points, undefined, undefined, 'price')).toBe('Price: 2 points, last $64,100')
  })

  it('names the race and ghost lines in bps and leaves out a hidden ghost', () => {
    const race = [{ t: 1000, v: -12 }]
    expect(chartSummary(points, race, 'hidden', 'bps')).toBe('Race: 1 point, last -12 bps')
    expect(chartSummary(points, race, points, 'bps')).toBe('Race: 1 point, last -12 bps. Ghost: 2 points, last 64100 bps')
  })

  it('is empty when no series has points', () => {
    expect(chartSummary([], undefined, undefined, 'price')).toBe('')
  })
})

describe('CalibrationChart text summary', () => {
  it('gives each bin its UP rate and n, and "No data yet" for an empty bin', () => {
    const html = renderToString(
      <CalibrationChart
        bins={[
          { bin: '0.4-0.5', n: 6, upRate: 0.33 },
          { bin: '0.5-0.6', n: 0, upRate: null },
        ]}
      />,
    )

    expect(html).toContain('0.4-0.5: 33% UP, n 6. 0.5-0.6: No data yet, n 0')
  })
})

describe('CalibrationChart server render', () => {
  it('labels each bin with n, including empty bins', () => {
    const html = renderToString(
      <CalibrationChart
        bins={[
          { bin: '0.4-0.5', n: 6, upRate: 0.33 },
          { bin: '0.5-0.6', n: 0, upRate: null },
        ]}
      />,
    )

    expect(html).toContain('n 6')
    expect(html).toContain('n 0')
    expect(html).toContain('0.5-0.6')
  })
})
