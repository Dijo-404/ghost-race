import type { ReactNode } from 'react'
import { cx } from './cx'

type Props = {
  caption: string
  children: ReactNode
  className?: string
}

// The wrapper scrolls sideways so a wide table never widens the page.
export function Table({ caption, children, className }: Props) {
  return (
    <div className={cx('overflow-x-auto rounded-xl border border-edge bg-surface-1', className)}>
      <table className="w-full min-w-max border-collapse text-left text-sm [&_td]:border-t [&_td]:border-line [&_td]:px-4 [&_td]:py-3 [&_td]:align-middle [&_th]:h-10 [&_th]:px-4 [&_th]:text-xs [&_th]:font-medium [&_th]:text-muted [&_thead_th]:bg-surface-2">
        <caption className="sr-only">{caption}</caption>
        {children}
      </table>
    </div>
  )
}
