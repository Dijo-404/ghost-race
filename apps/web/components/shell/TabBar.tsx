'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { useEffect, useRef, useState } from 'react'
import { MORE_LINKS, TAB_LINKS, isActive } from './nav'

const ITEM = 'flex min-h-14 w-full items-center justify-center text-[11px] leading-4'
const SHEET_ROW = 'flex min-h-11 items-center rounded-lg px-3 text-[15px] transition-colors'
const FOCUSABLE = 'a[href], button:not([disabled])'

export function TabBar() {
  const pathname = usePathname()
  const [open, setOpen] = useState(false)
  const [openedFor, setOpenedFor] = useState(pathname)
  const more = useRef<HTMLButtonElement>(null)
  const sheet = useRef<HTMLDivElement>(null)
  const moreActive = MORE_LINKS.some((link) => isActive(pathname, link.href))

  if (openedFor !== pathname) {
    setOpenedFor(pathname)
    setOpen(false)
  }

  useEffect(() => {
    if (!open) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    const wide = window.matchMedia('(min-width: 1024px)')
    const closeWhenWide = () => {
      if (wide.matches) setOpen(false)
    }
    wide.addEventListener('change', closeWhenWide)

    const items = () => Array.from(sheet.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
    items()[0]?.focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false)
        more.current?.focus()
        return
      }
      if (e.key !== 'Tab') return
      const list = items()
      const first = list[0]
      const last = list[list.length - 1]
      if (!first || !last) return
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = previous
      wide.removeEventListener('change', closeWhenWide)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  function closeSheet() {
    setOpen(false)
    more.current?.focus()
  }

  return (
    <>
      {open ? (
        <>
          <div aria-hidden="true" onClick={closeSheet} className="fixed inset-0 z-40 bg-ink/70 lg:hidden" />
          <div
            ref={sheet}
            id="more-sheet"
            role="dialog"
            aria-modal="true"
            aria-labelledby="more-sheet-title"
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[80dvh] flex-col rounded-t-2xl border-t border-edge-strong bg-surface-1 pb-[env(safe-area-inset-bottom)] lg:hidden"
          >
            <div className="flex items-center justify-between px-4 pt-3">
              <h2 id="more-sheet-title" className="text-sm font-medium text-paper">
                More
              </h2>
              <button type="button" onClick={closeSheet} className="inline-flex min-h-11 items-center rounded-lg px-3 text-sm text-soft hover:text-paper">
                Close
              </button>
            </div>
            <nav aria-label="More" className="overflow-y-auto p-2">
              <ul className="flex flex-col">
                {MORE_LINKS.map((link) => {
                  const active = isActive(pathname, link.href)
                  return (
                    <li key={link.href}>
                      <Link
                        href={link.href}
                        aria-current={active ? 'page' : undefined}
                        className={`${SHEET_ROW} ${active ? 'bg-surface-3 font-medium text-paper' : 'text-soft hover:bg-surface-2 hover:text-paper'}`}
                      >
                        {link.label}
                      </Link>
                    </li>
                  )
                })}
              </ul>
            </nav>
          </div>
        </>
      ) : null}
      <nav aria-label="App" className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-ink/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <ul className="flex">
          {TAB_LINKS.map((link) => {
            const active = isActive(pathname, link.href)
            return (
              <li key={link.href} className="min-w-0 flex-1">
                <Link
                  href={link.href}
                  aria-current={active ? 'page' : undefined}
                  className={`${ITEM} ${active ? 'font-medium text-paper' : 'text-muted'}`}
                >
                  {link.label}
                </Link>
              </li>
            )
          })}
          <li className="min-w-0 flex-1">
            <button
              ref={more}
              type="button"
              aria-haspopup="dialog"
              aria-expanded={open}
              aria-controls={open ? 'more-sheet' : undefined}
              onClick={() => setOpen((v) => !v)}
              className={`${ITEM} ${moreActive ? 'font-medium text-paper' : 'text-muted'}`}
            >
              More
            </button>
          </li>
        </ul>
      </nav>
    </>
  )
}
