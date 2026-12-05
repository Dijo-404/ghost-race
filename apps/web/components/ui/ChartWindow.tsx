import type { ReactNode } from 'react'
import { cx } from './cx'

export type SeriesTag = { label: string; color: 'ghost' | 'player' }

type Props = {
  title: string
  tags?: SeriesTag[]
  // Text alternative for the drawn chart.
  summary: string
  className?: string
  children: ReactNode
}

const SWATCH = { ghost: 'bg-ghost', player: 'bg-player' } as const

export function ChartWindow({ title, tags = [], summary, className, children }: Props) {
  return (
    <figure className={cx('overflow-hidden rounded-xl border border-edge bg-surface-1', className)}>
      <figcaption className="flex flex-wrap items-center justify-between gap-3 border-b border-edge bg-surface-2 px-4 py-2.5">
        <span className="font-mono text-xs text-soft">{title}</span>
        {tags.length > 0 ? (
          <ul className="flex flex-wrap gap-2">
            {tags.map((tag) => (
              <li key={tag.label} className="inline-flex items-center gap-1.5 rounded-md border border-edge bg-surface-3 px-2 py-0.5 font-mono text-xs text-soft">
                <span aria-hidden="true" className={cx('size-2 rounded-sm', SWATCH[tag.color])} />
                {tag.label}
              </li>
            ))}
          </ul>
        ) : null}
      </figcaption>
      <div className="p-4">{children}</div>
      <p className="sr-only">{summary}</p>
    </figure>
  )
}
