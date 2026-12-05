'use client'

import { useEffect, useRef } from 'react'
import uPlot from 'uplot'
import 'uplot/dist/uPlot.min.css'
import { alignSeries, toSeries, type ChartPoint, type Series } from './data'

type Props = {
  price: ChartPoint[]
  player?: ChartPoint[]
  ghost?: 'hidden' | ChartPoint[]
  unit?: 'price' | 'bps'
  height?: number
  ariaLabel: string
}

function cssVar(name: string) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim()
}

function bpsRange(_u: uPlot, min: number | null, max: number | null): [number, number] {
  const lo = Math.min(min ?? 0, 0)
  const hi = Math.max(max ?? 0, 0)
  const pad = (hi - lo) * 0.1 || 1
  return [lo - pad, hi + pad]
}

function priceRange(_u: uPlot, min: number | null, max: number | null): [number, number] {
  const lo = min ?? 0
  const hi = max ?? 0
  const pad = (hi - lo) * 0.1 || Math.abs(lo) * 0.001 || 1
  return [lo - pad, hi + pad]
}

const AXIS_FONT ='12px ui-monospace, monospace'

export function yAxisSize(u: Pick<uPlot, 'ctx'>, values: string[] | null) {
  const { ctx } = u
  ctx.save()
  ctx.font = AXIS_FONT
  const widest = Math.max(0, ...(values ?? []).map((v) => ctx.measureText(v).width))
  ctx.restore()
  return Math.ceil(widest) + 16
}

function zeroBaseline(color: string) {
  return (u: uPlot) => {
    const y = u.valToPos(0, 'y', true)
    const { top, left, width, height } = u.bbox
    if (y < top || y > top + height) return
    const { ctx } = u
    ctx.save()
    ctx.setLineDash([6, 6])
    ctx.strokeStyle = color
    ctx.beginPath()
    ctx.moveTo(left, y)
    ctx.lineTo(left + width, y)
    ctx.stroke()
    ctx.restore()
  }
}

function formatValue(v: number, unit: 'price' | 'bps'): string {
  return unit === 'bps' ? `${v} bps` : `$${v.toLocaleString('en-US')}`
}

// The text alternative for the drawn lines: each series, its point count and its last value.
export function chartSummary(
  price: ChartPoint[],
  player: ChartPoint[] | undefined,
  ghost: 'hidden' | ChartPoint[] | undefined,
  unit: 'price' | 'bps',
): string {
  const lines: [string, ChartPoint[]][] =
    unit === 'bps'
      ? [
          ...(player ? [['Race', player] as [string, ChartPoint[]]] : []),
          ...(Array.isArray(ghost) ? [['Ghost', ghost] as [string, ChartPoint[]]] : []),
        ]
      : [['Price', price]]
  return lines
    .filter(([, pts]) => pts.length > 0)
    .map(([name, pts]) => {
      const count = pts.length === 1 ? '1 point' : `${pts.length} points`
      const latest = pts.reduce((a, b) => (b.t >= a.t ? b : a))
      return `${name}: ${count}, last ${formatValue(latest.v, unit)}`
    })
    .join('. ')
}

export function PriceChart({ price, player, ghost, unit = 'price', height = 220, ariaLabel }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const plotting = price.length > 0
  const bps = unit === 'bps'
  const summary = chartSummary(price, player, ghost, unit)

  useEffect(() => {
    const el = box.current
    if (!el || !plotting) return
    const paper = cssVar('--color-paper')
    const muted = cssVar('--color-muted')
    const line = cssVar('--color-line')
    const fmt = (v: number) => formatValue(v, unit)

    const series: Series[] = []
    const defs: uPlot.Series[] = []
    if (!bps) {
      series.push(toSeries(price))
      defs.push({ label: 'Price', stroke: paper, width: 2 })
    } else {
      if (player) {
        series.push(toSeries(player))
        defs.push({ label: 'Race', stroke: cssVar('--color-player'), width: 2, spanGaps: true })
      }
      if (Array.isArray(ghost)) {
        series.push(toSeries(ghost))
        defs.push({ label: 'Ghost', stroke: cssVar('--color-ghost'), width: 2, spanGaps: true })
      }
    }
    if (series.length === 0) return

    const data = alignSeries(series)
    const xs = data[0] ?? []
    const x0 = xs.length === 1 ? (xs[0] as number) : undefined
    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      legend: { show: false },
      cursor: { drag: { x: false, y: false } },
      scales: {
        x: { time: true, ...(x0 === undefined ? {} : { range: [x0 - 150, x0 + 150] as [number, number] }) },
        y: { range: bps ? bpsRange : priceRange },
      },
      axes: [
        { stroke: muted, grid: { stroke: line }, font: AXIS_FONT, space: 110 },
        {
          stroke: muted,
          grid: { stroke: line },
          font: AXIS_FONT,
          values: (_u, vals) => vals.map(fmt),
          size: yAxisSize,
        },
      ],
      series: [{}, ...defs],
      hooks: { draw: ghost === 'hidden' ? [zeroBaseline(muted)] : [] },
    }

    const plot = new uPlot(opts, data as uPlot.AlignedData, el)
    const ro = new ResizeObserver(() => plot.setSize({ width: el.clientWidth, height }))
    ro.observe(el)
    return () => {
      ro.disconnect()
      plot.destroy()
    }
  }, [price, player, ghost, unit, height, plotting, bps])

  const legend = [
    ...(!bps && plotting ? [{ name: 'Price', cls: 'text-paper' }] : []),
    ...(bps && player ? [{ name: 'Race', cls: 'text-player' }] : []),
    ...(bps && Array.isArray(ghost) ? [{ name: 'Ghost', cls: 'text-ghost' }] : []),
    ...(ghost === 'hidden' ? [{ name: 'Ghost hidden', cls: 'text-muted' }] : []),
  ]

  return (
    <figure className="w-full">
      <div className="relative w-full" style={{ height }}>
        <div ref={box} role="img" aria-label={`${ariaLabel}. ${summary}`} className="h-full w-full" />
        {!plotting && (
          <p className="absolute inset-0 flex items-center justify-center text-sm text-muted">No prices yet</p>
        )}
      </div>
      {legend.length > 0 && (
        <figcaption className="mt-2 flex flex-wrap gap-4 text-xs">
          {legend.map((item) => (
            <span key={item.name} className={item.cls}>
              {item.name}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  )
}
