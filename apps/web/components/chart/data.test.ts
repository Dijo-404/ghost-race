import { describe, expect, it } from 'vitest'
import { alignSeries, toSeries } from './data'

describe('toSeries', () => {
  it('sorts by time and converts milliseconds to seconds', () => {
    const [xs, ys] = toSeries([
      { t: 2000, v: 2 },
      { t: 1000, v: 1 },
      { t: 3500, v: 3 },
    ])

    expect(xs).toEqual([1, 2, 3.5])
    expect(ys).toEqual([1, 2, 3])
  })

  it('drops points with non-finite time or value', () => {
    const [xs, ys] = toSeries([
      { t: 1000, v: 1 },
      { t: 2000, v: Number.NaN },
      { t: Number.NaN, v: 3 },
      { t: 3000, v: Number.POSITIVE_INFINITY },
      { t: 4000, v: 4 },
    ])

    expect(xs).toEqual([1, 4])
    expect(ys).toEqual([1, 4])
  })

  it('returns empty arrays for no points', () => {
    expect(toSeries([])).toEqual([[], []])
  })
})

describe('alignSeries', () => {
  it('merges x values and leaves gaps as null', () => {
    const data = alignSeries([
      [[1, 2], [10, 20]],
      [[2, 3], [5, 6]],
    ])

    expect(data).toEqual([
      [1, 2, 3],
      [10, 20, null],
      [null, 5, 6],
    ])
  })
})
