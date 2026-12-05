import type { ReactNode } from 'react'
import { cx } from './cx'

type Props = {
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}

export function EmptyState({ title, children, action, className }: Props) {
  return (
    <div className={cx('flex flex-col items-start gap-3 rounded-xl border border-dashed border-edge-strong bg-surface-1 p-6', className)}>
      <p className="text-headline text-paper">{title}</p>
      {children ? <div className="text-[15px] leading-6 text-muted">{children}</div> : null}
      {action ? <div className="mt-1">{action}</div> : null}
    </div>
  )
}
