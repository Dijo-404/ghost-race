import Link from 'next/link'
import { cx } from './cx'

export type PortraitSample = { ts: string; price: string }

type Props = {
  id: string
  // Ghost move once revealed, for example "UP 42 bps". Null while sealed.
  move?: string | null
  verdict?: string | null
  samples?: PortraitSample[] | null
  verifyHref?: string
  replayHref?: string
  className?: string
}

const W = 120
const H = 40

export function sparkline(samples: PortraitSample[] | null | undefined): { d: string; count: number; first: number; last: number } | null {
  const points = (samples ?? [])
    .map((s) => Number(s.price))
    .filter((v) => Number.isFinite(v))
  if (points.length < 2) return null
  const lo = Math.min(...points)
  const hi = Math.max(...points)
  const span = hi - lo || 1
  const d = points
    .map((v, i) => {
      const x = (i / (points.length - 1)) * W
      const y = H - ((v - lo) / span) * H
      return `${i === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`
    })
    .join(' ')
  const first = points[0] ?? 0
  const last = points[points.length - 1] ?? 0
  return { d, count: points.length, first, last }
}

const LINK = 'rounded-sm font-mono text-xs text-primary-hover underline-offset-4 hover:underline'

export function RoundPortrait({ id, move, verdict, samples, verifyHref, replayHref, className }: Props) {
  const line = sparkline(samples)
  return (
    <article className={cx('flex flex-col gap-3 rounded-xl border border-edge bg-surface-1 p-4', className)}>
      <header className="flex items-center justify-between gap-2">
        <p className="font-mono text-xs text-muted">Round {id}</p>
      </header>
      {line ? (
        <svg
          role="img"
          aria-label={`Price trend over ${line.count} samples, from ${line.first} to ${line.last}`}
          viewBox={`0 0 ${W} ${H}`}
          preserveAspectRatio="none"
          className="h-10 w-full overflow-visible"
        >
          <path d={line.d} fill="none" stroke="var(--color-ghost)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </svg>
      ) : (
        <p className="flex h-10 items-center font-mono text-xs text-faint">No data yet</p>
      )}
      <p className="font-mono text-[13px] text-soft">
        ghost {move ?? 'sealed'} · {verdict ?? 'no result yet'}
      </p>
      {verifyHref || replayHref ? (
        <footer className="flex gap-4">
          {verifyHref ? (
            <Link href={verifyHref} className={cx(LINK, 'inline-flex min-h-11 min-w-11 items-center md:min-h-0 md:min-w-0')}>
              Verify<span className="sr-only"> {id}</span>
            </Link>
          ) : null}
          {replayHref ? (
            <Link href={replayHref} className={cx(LINK, 'inline-flex min-h-11 min-w-11 items-center md:min-h-0 md:min-w-0')}>
              Replay<span className="sr-only"> {id}</span>
            </Link>
          ) : null}
        </footer>
      ) : null}
    </article>
  )
}
