import type { HTMLAttributes } from 'react'
import { cx } from './cx'

export type Tone = 'neutral' | 'success' | 'warn' | 'danger' | 'accent'

const TONE: Record<Tone, string> = {
  neutral: 'border-edge-strong bg-surface-3 text-soft',
  success: 'border-win/30 bg-win/10 text-win',
  warn: 'border-warn/30 bg-warn/10 text-warn',
  danger: 'border-fail/30 bg-fail/10 text-fail',
  accent: 'border-primary/40 bg-primary/15 text-primary-hover',
}

const DOT: Record<Tone, string> = {
  neutral: 'bg-soft',
  success: 'bg-win',
  warn: 'bg-warn',
  danger: 'bg-fail',
  accent: 'bg-primary-hover',
}

type Common = HTMLAttributes<HTMLSpanElement> & { tone?: Tone; dot?: boolean; pulse?: boolean }

function Dot({ tone, pulse }: { tone: Tone; pulse: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx('size-1.5 shrink-0 rounded-full', DOT[tone], pulse && 'animate-pulse motion-reduce:animate-none')}
    />
  )
}

export function Badge({ tone = 'neutral', dot = false, pulse = false, className, children, ...rest }: Common) {
  return (
    <span
      {...rest}
      className={cx(
        'inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 font-mono text-xs leading-5',
        TONE[tone],
        className,
      )}
    >
      {dot ? <Dot tone={tone} pulse={pulse} /> : null}
      {children}
    </span>
  )
}

export function StatusPill({ tone = 'neutral', dot = true, pulse = false, className, children, ...rest }: Common) {
  return (
    <span
      {...rest}
      className={cx(
        'inline-flex items-center gap-2 rounded-full border px-3 py-1 font-mono text-xs leading-5 whitespace-nowrap',
        TONE[tone],
        className,
      )}
    >
      {dot ? <Dot tone={tone} pulse={pulse} /> : null}
      {children}
    </span>
  )
}
