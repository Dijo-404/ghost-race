import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { CalibrationChart } from './CalibrationChart'
import { PriceChart } from './PriceChart'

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

describe('CalibrationChart server render', () => {
  it('labels each bin with n, including empty bins', () => {
    const html = renderToString(
      <CalibrationChart
        bins={[
          { bin: '0.4-0.5', n: 6, upRate: 0.33 },
          { bin: '0.5-0.6', n: 0, upRate: null as unknown as number },
        ]}
      />,
    )

    expect(html).toContain('n 6')
    expect(html).toContain('n 0')
    expect(html).toContain('0.5-0.6')
  })
})
