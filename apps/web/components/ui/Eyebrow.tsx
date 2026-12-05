import type { HTMLAttributes } from 'react'
import { cx } from './cx'

export function Eyebrow({ className, ...rest }: HTMLAttributes<HTMLParagraphElement>) {
  return <p {...rest} className={cx('eyebrow', className)} />
}
