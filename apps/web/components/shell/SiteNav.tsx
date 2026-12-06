'use client'

import Link from 'next/link'
import { useEffect, useRef, useState } from 'react'
import { Button } from '@/components/ui/Button'
import { Container } from '@/components/ui/Container'
import { siteLinks } from '@/lib/site'
import { MARKETING_LINKS } from './nav'
import { Wordmark } from './Wordmark'

const LINK = 'inline-flex min-h-11 min-w-11 items-center rounded-sm text-soft transition-colors hover:text-paper'

export function SiteNav() {
  const [open, setOpen] = useState(false)
  const menuButton = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    if (!open) return
    function onKey(e: KeyboardEvent) {
      if (e.key !== 'Escape') return
      setOpen(false)
      menuButton.current?.focus()
    }
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const wide = window.matchMedia('(min-width: 768px)')
    const closeWhenWide = () => {
      if (wide.matches) setOpen(false)
    }
    wide.addEventListener('change', closeWhenWide)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      wide.removeEventListener('change', closeWhenWide)
      document.body.style.overflow = previous
    }
  }, [open])

  return (
    <header
      onBlur={(event) => {
        if (open && !event.currentTarget.contains(event.relatedTarget)) setOpen(false)
      }}
      className="sticky top-0 z-40 border-b border-edge bg-ink/90 backdrop-blur"
    >
      <Container className="flex h-16 items-center gap-4 md:gap-6">
        <Wordmark />
        <nav aria-label="Main" className="ml-auto hidden md:block">
          <ul className="flex items-center gap-4 text-[13px]">
            {MARKETING_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className={LINK}>
                  {link.label}
                </Link>
              </li>
            ))}
            <li>
              <a href={siteLinks.docs} target="_blank" rel="noopener noreferrer" className={LINK}>
                Docs<span className="sr-only"> (opens in a new tab)</span>
              </a>
            </li>
          </ul>
        </nav>
        <div className="hidden items-center gap-4 md:flex">
          <span aria-hidden="true" className="h-5 w-px bg-line" />
          <Link href="/connect" className="inline-flex min-h-11 items-center rounded-sm text-[13px] text-soft transition-colors hover:text-paper">
            Sign in
          </Link>
          <Button href="/app" variant="inverse" size="md">
            Launch app
          </Button>
        </div>
        <button
          ref={menuButton}
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          aria-controls="site-menu"
          aria-label={open ? 'Close menu' : 'Open menu'}
          className="ml-auto inline-flex size-11 items-center justify-center rounded-lg text-soft hover:text-paper md:hidden"
        >
          <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5">
            {open ? (
              <path d="M5 5l10 10M15 5L5 15" />
            ) : (
              <path d="M3 6h14M3 10h14M3 14h14" />
            )}
          </svg>
        </button>
      </Container>
      {open ? (
        <div id="site-menu" className="max-h-[calc(100dvh-4rem)] overflow-y-auto border-t border-edge bg-ink md:hidden">
          <Container className="flex flex-col py-4">
            <nav aria-label="Mobile">
              <ul className="flex flex-col">
                {MARKETING_LINKS.map((link) => (
                  <li key={link.href}>
                    <Link href={link.href} onClick={() => setOpen(false)} className="flex min-h-11 items-center text-[15px] text-soft hover:text-paper">
                      {link.label}
                    </Link>
                  </li>
                ))}
                <li>
                  <a
                    href={siteLinks.docs}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="flex min-h-11 items-center text-[15px] text-soft hover:text-paper"
                  >
                    Docs<span className="sr-only"> (opens in a new tab)</span>
                  </a>
                </li>
              </ul>
            </nav>
            <div className="mt-3 flex flex-col gap-3 border-t border-line pt-4">
              <Link href="/connect" onClick={() => setOpen(false)} className="flex min-h-11 items-center text-[15px] text-soft hover:text-paper">
                Sign in
              </Link>
              <Button href="/app" variant="inverse" size="lg" onClick={() => setOpen(false)}>
                Launch app
              </Button>
            </div>
          </Container>
        </div>
      ) : null}
    </header>
  )
}
