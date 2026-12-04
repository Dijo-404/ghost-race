export type ChartPoint = { t: number; v: number }

export type Series = [number[], number[]]

export function toSeries(points: ChartPoint[]): Series {
  const clean = points
    .filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v))
    .sort((a, b) => a.t - b.t)
  return [clean.map((p) => p.t / 1000), clean.map((p) => p.v)]
}

export function alignSeries(series: Series[]): (number | null)[][] {
  const xs = [...new Set(series.flatMap(([x]) => x))].sort((a, b) => a - b)
  return [
    xs,
    ...series.map(([x, y]) => {
      const byX = new Map<number, number | undefined>(x.map((t, i) => [t, y[i]] as const))
      return xs.map((t) => byX.get(t) ?? null)
    }),
  ]
}
