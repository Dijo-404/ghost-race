import { cx } from './cx'

type Props = {
  label: string
  // null means no data yet; the value is never invented.
  value: string | number | null
  sampleSize?: number | null
  note?: string
  className?: string
}

export function Stat({ label, value, sampleSize, note, className }: Props) {
  const missing = value === null || value === undefined
  return (
    <dl className={cx('flex min-w-0 flex-col gap-2', className)}>
      <dt className="eyebrow">{label}</dt>
      <dd className="flex flex-col gap-1">
        <span className={cx('tnum', missing ? 'text-[15px] text-faint' : 'text-display-md text-paper')}>
          {missing ? 'No data yet' : String(value)}
        </span>
        {sampleSize !== undefined ? (
          <span className="font-mono text-xs text-faint">{sampleSize === null ? 'n = 0' : `n = ${sampleSize}`}</span>
        ) : null}
        {note ? <span className="text-[13px] leading-5 text-muted">{note}</span> : null}
      </dd>
    </dl>
  )
}
