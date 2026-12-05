import type { HTMLAttributes } from 'react'
import { cx } from './cx'

export type CardVariant = 'flat' | 'panel' | 'featured'

const VARIANT: Record<CardVariant, string> = {
  flat: 'rounded-xl border border-edge bg-surface-1 p-6',
  panel: 'rounded-2xl border border-edge bg-surface-2 p-6',
  featured: 'rounded-xl border border-edge-strong bg-surface-2 p-6',
}

export function Card({
  variant = 'flat',
  className,
  ...rest
}: HTMLAttributes<HTMLDivElement> & { variant?: CardVariant }) {
  return <div {...rest} className={cx(VARIANT[variant], className)} />
}
