import type { ReactNode } from 'react'
import { cx } from './cx'

export type KeyValueRow = { label: string; value: ReactNode }

type Props = {
  title?: string
  rows: KeyValueRow[]
  // A status token (for example a StatusPill) shown in the footer row.
  status?: ReactNode
  className?: string
}

const CORNER = 'absolute size-2.5 border-edge-strong'

export function KeyValuePanel({ title, rows, status, className }: Props) {
  return (
    <section className={cx('relative rounded-2xl border border-edge bg-surface-1 p-5', className)}>
      <span aria-hidden="true" className={cx(CORNER, 'left-[-1px] top-[-1px] border-l border-t')} />
      <span aria-hidden="true" className={cx(CORNER, 'right-[-1px] top-[-1px] border-r border-t')} />
      <span aria-hidden="true" className={cx(CORNER, 'bottom-[-1px] left-[-1px] border-b border-l')} />
      <span aria-hidden="true" className={cx(CORNER, 'bottom-[-1px] right-[-1px] border-b border-r')} />
      {title ? <p className="eyebrow mb-3">{title}</p> : null}
      <dl className="flex flex-col divide-y divide-line">
        {rows.map((row) => (
          <div key={row.label} className="flex items-center justify-between gap-4 py-2.5">
            <dt className="font-mono text-xs uppercase tracking-[0.06em] text-muted">{row.label}</dt>
            <dd className="min-w-0 break-all text-right font-mono text-[13px] text-soft">{row.value}</dd>
          </div>
        ))}
      </dl>
      {status ? <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3">{status}</div> : null}
    </section>
  )
}
