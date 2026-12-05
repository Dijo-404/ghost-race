'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import type { ReactNode } from 'react'
import { Container } from '@/components/ui/Container'
import { UtcClock } from '@/components/ui/UtcClock'
import { RoundStatusPill } from './RoundStatusPill'
import { WalletChip } from './WalletChip'
import { Wordmark } from './Wordmark'
import { APP_LINKS, isActive } from './nav'

export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname()

  return (
    <div className="min-h-dvh bg-ink">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 flex-col border-r border-line bg-ink lg:flex">
        <div className="flex h-16 items-center px-6">
          <Wordmark />
        </div>
        <nav aria-label="App" className="flex flex-col gap-1 px-3 py-4">
          {APP_LINKS.map((link) => {
            const active = isActive(pathname, link.href)
            return (
              <Link
                key={link.href}
                href={link.href}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-10 items-center rounded-lg px-3 text-sm transition-colors ${
                  active ? 'bg-surface-3 font-medium text-paper' : 'text-muted hover:bg-surface-2 hover:text-soft'
                }`}
              >
                {link.label}
              </Link>
            )
          })}
        </nav>
      </aside>

      <div className="lg:pl-60">
        <header className="sticky top-0 z-30 border-b border-line bg-ink/90 backdrop-blur">
          <div className="flex h-16 items-center gap-2 px-6 md:gap-4 md:px-8">
            <div className="lg:hidden">
              <Wordmark />
            </div>
            <div className="ml-auto flex min-w-0 items-center gap-2 md:gap-4">
              <RoundStatusPill />
              <UtcClock className="hidden md:inline" />
              <WalletChip />
            </div>
          </div>
        </header>

        <main id="main" className="pb-24 pt-8 lg:pb-16">
          <Container>{children}</Container>
        </main>
      </div>

      <nav aria-label="App" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-ink/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <ul className="flex">
          {APP_LINKS.map((link) => {
            const active = isActive(pathname, link.href)
            return (
              <li key={link.href} className="min-w-0 flex-1">
                <Link
                  href={link.href}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-14 items-center justify-center text-[10px] min-[360px]:text-[11px] ${
                    active ? 'font-medium text-paper' : 'text-muted'
                  }`}
                >
                  {link.short}
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}
