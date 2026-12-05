import type { ReactNode } from 'react'
import { Container } from '../ui/Container'
import { Eyebrow } from '../ui/Eyebrow'
import { cx } from '../ui/cx'

// Label in the left 4 of 12 columns, content in the right 8.
export function Split({
  id,
  eyebrow,
  title,
  description,
  className,
  children,
}: {
  id: string
  eyebrow: string
  title: ReactNode
  description?: ReactNode
  className?: string
  children: ReactNode
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className={cx('py-16 md:py-24', className)}>
      <Container className="grid gap-10 lg:grid-cols-12">
        <div className="lg:col-span-4">
          <Eyebrow>{eyebrow}</Eyebrow>
          <h2 id={`${id}-title`} className="mt-3 text-display-md tracking-[-0.02em] text-muted md:text-display-lg">
            {title}
          </h2>
          {description ? <div className="mt-4 text-[15px] leading-6 text-muted">{description}</div> : null}
        </div>
        <div className="min-w-0 lg:col-span-8">{children}</div>
      </Container>
    </section>
  )
}
