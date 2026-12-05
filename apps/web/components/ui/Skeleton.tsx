import { cx } from './cx'

type Props = {
  label?: string
  className?: string
}

export function Skeleton({ label = 'Loading', className }: Props) {
  return (
    <div
      role="status"
      aria-label={label}
      className={cx('animate-pulse rounded-md bg-surface-3 motion-reduce:animate-none', className)}
    />
  )
}
