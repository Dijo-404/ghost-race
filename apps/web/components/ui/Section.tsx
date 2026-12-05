import type { ReactNode } from 'react'
import { cx } from './cx'
import { Eyebrow } from './Eyebrow'

type Props = {
  id?: string
  eyebrow?: string
  title?: string
  // The part of the title that stays white; the rest of the title is muted.
  highlight?: string
  description?: ReactNode
  className?: string
  children?: ReactNode
}

function Title({ text, highlight }: { text: string; highlight?: string }) {
  const at = highlight ? text.indexOf(highlight) : -1
  if (!highlight || at < 0) return <>{text}</>
  return (
    <>
      {text.slice(0, at)}
      <span className="text-paper">{highlight}</span>
      {text.slice(at + highlight.length)}
    </>
  )
}

export function Section({ id, eyebrow, title, highlight, description, className, children }: Props) {
  return (
    <section id={id} aria-labelledby={title && id ? `${id}-title` : undefined} className={cx('py-16 md:py-24', className)}>
      {eyebrow ? <Eyebrow>{eyebrow}</Eyebrow> : null}
      {title ? (
        <h2
          id={id ? `${id}-title` : undefined}
          className="mt-3 text-display-md tracking-[-0.02em] text-muted md:text-display-lg"
        >
          <Title text={title} highlight={highlight} />
        </h2>
      ) : null}
      {description ? <div className="mt-4 max-w-2xl text-[15px] leading-6 text-soft">{description}</div> : null}
      {children ? <div className="mt-10">{children}</div> : null}
    </section>
  )
}
