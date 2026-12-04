'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'

export const screens = [
  { href: '/', label: 'Race' },
  { href: '/live', label: 'Live' },
  { href: '/fortune', label: 'Fortune' },
  { href: '/ghost', label: 'Ghost' },
  { href: '/ledger', label: 'Ledger' },
  { href: '/onboarding', label: 'Start' },
] as const

export function Nav() {
  const pathname = usePathname()

  return (
    <nav
      aria-label="Main"
      className="fixed inset-x-0 bottom-0 border-t border-line bg-ink/95 pb-[env(safe-area-inset-bottom)] backdrop-blur"
    >
      <ul className="mx-auto flex max-w-md justify-around">
        {screens.map(({ href, label }) => {
          const active = href === '/' ? pathname === '/' : pathname.startsWith(href)
          return (
            <li key={href} className="flex-1">
              <Link
                href={href}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-14 items-center justify-center text-sm ${
                  active ? 'font-semibold text-paper' : 'text-muted'
                }`}
              >
                {label}
              </Link>
            </li>
          )
        })}
      </ul>
    </nav>
  )
}
