import Link from 'next/link'
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react'
import { cx } from './cx'

export type ButtonVariant = 'primary' | 'inverse' | 'secondary' | 'tertiary'
export type ButtonSize = 'md' | 'lg'
export type ButtonShape = 'square' | 'pill'

type Shared = {
  variant?: ButtonVariant
  size?: ButtonSize
  shape?: ButtonShape
  loading?: boolean
  className?: string
  children: ReactNode
}

export type ButtonProps = Shared &
  ButtonHTMLAttributes<HTMLButtonElement> & { href?: undefined }

export type LinkButtonProps = Shared &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'href'> & { href: string }

const BASE =
  'inline-flex items-center justify-center gap-2 whitespace-nowrap text-sm font-medium transition-colors disabled:pointer-events-none disabled:opacity-50'

const SIZE: Record<ButtonSize, string> = {
  md: 'min-h-11 px-4 md:min-h-10',
  lg: 'min-h-11 px-5 md:min-h-12 md:text-[15px]',
}

const VARIANT: Record<ButtonVariant, string> = {
  primary: 'bg-primary text-paper hover:bg-primary-hover active:bg-primary-press',
  inverse: 'bg-inverse text-inverse-ink hover:bg-white',
  secondary: 'border border-edge-strong bg-surface-2 text-paper hover:bg-surface-3',
  tertiary: 'text-soft hover:text-paper',
}

const SHAPE: Record<ButtonShape, string> = {
  square: 'rounded-lg',
  pill: 'rounded-full',
}

function classesFor({ variant = 'primary', size = 'md', shape, className }: Shared): string {
  const resolvedShape = shape ?? (variant === 'inverse' ? 'pill' : 'square')
  return cx(BASE, SIZE[size], VARIANT[variant], SHAPE[resolvedShape], className)
}

function Spinner() {
  return (
    <span
      aria-hidden="true"
      className="size-3.5 animate-spin rounded-full border-2 border-current border-t-transparent motion-reduce:animate-none"
    />
  )
}

export function Button(props: ButtonProps | LinkButtonProps) {
  const { variant, size, shape, loading = false, className, children, ...rest } = props as Shared & Record<string, unknown>
  const classes = classesFor({ variant, size, shape, loading, className, children })
  const content = (
    <>
      {loading ? <Spinner /> : null}
      {children}
    </>
  )

  if (typeof rest.href === 'string') {
    const { href, ...anchor } = rest as LinkButtonProps
    return (
      <Link
        {...anchor}
        href={href}
        className={classes}
        aria-busy={loading || undefined}
      >
        {content}
      </Link>
    )
  }

  const { type = 'button', disabled, ...buttonRest } = rest as ButtonHTMLAttributes<HTMLButtonElement>
  return (
    <button
      {...buttonRest}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={classes}
    >
      {content}
    </button>
  )
}
