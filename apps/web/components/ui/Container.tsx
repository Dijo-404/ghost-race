import type { HTMLAttributes } from 'react'
import { cx } from './cx'

export function Container({ className, ...rest }: HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cx('mx-auto w-full max-w-[1280px] px-6 md:px-8', className)} />
}
