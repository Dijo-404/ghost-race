import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CalibrationChart } from './CalibrationChart'
import { PriceChart, yAxisSize } from './PriceChart'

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
