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

const AXIS_FONT = '12px ui-monospace, monospace'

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

export function PriceChart({ price, player, ghost, unit = 'price', height = 220, ariaLabel }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const plotting = price.length > 0
  const bps = unit === 'bps'

  useEffect(() => {
    const el = box.current
    if (!el || !plotting) return
    const paper = cssVar('--color-paper')
    const muted = cssVar('--color-muted')
    const line = cssVar('--color-line')
    const fmt = bps ? (v: number) => `${v} bps` : (v: number) => `$${v.toLocaleString('en-US')}`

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

    const opts: uPlot.Options = {
      width: el.clientWidth,
      height,
      legend: { show: false },
      cursor: { drag: { x: false, y: false } },
      scales: { x: { time: true }, y: bps ? { range: bpsRange } : {} },
      axes: [
        { stroke: muted, grid: { stroke: line }, font: AXIS_FONT },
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

    const plot = new uPlot(opts, alignSeries(series) as uPlot.AlignedData, el)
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
        <div ref={box} role="img" aria-label={ariaLabel} className="h-full w-full" />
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
