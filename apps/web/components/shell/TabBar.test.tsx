// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

let pathname = '/app'
vi.mock('next/navigation', () => ({ usePathname: () => pathname }))

import { TabBar } from './TabBar'

let host: HTMLDivElement
let root: Root
let wideListener: (() => void) | null
let wide = false

beforeEach(() => {
  pathname = '/app'
  wideListener = null
  wide = false
  window.matchMedia = vi.fn(() => ({
    get matches() {
      return wide
    },
    addEventListener: (_: string, fn: () => void) => {
      wideListener = fn
    },
    removeEventListener: () => {
      wideListener = null
    },
  })) as unknown as typeof window.matchMedia
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  act(() => root.render(<TabBar />))
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.body.style.overflow = ''
})

function more(): HTMLButtonElement {
  return host.querySelector('button[aria-haspopup="dialog"]') as HTMLButtonElement
}

function openSheet() {
  act(() => more().click())
}

describe('TabBar', () => {
  it('shows five items with More last and no dialog until it is opened', () => {
    const labels = Array.from(host.querySelectorAll('nav[aria-label="App"] li')).map((li) => li.textContent)
    expect(labels).toEqual(['Overview', 'Live', 'Fortune', 'My picks', 'More'])
    expect(more().getAttribute('aria-expanded')).toBe('false')
    expect(host.querySelector('[role="dialog"]')).toBeNull()
  })

  it('opens a modal sheet listing the four secondary pages and focuses its first control', () => {
    openSheet()
    const dialog = host.querySelector('[role="dialog"]') as HTMLElement
    expect(dialog.getAttribute('aria-modal')).toBe('true')
    expect(more().getAttribute('aria-expanded')).toBe('true')
    const links = Array.from(dialog.querySelectorAll('a')).map((a) => a.textContent)
    expect(links).toEqual(['Ghost', 'Ledger', 'Verify', 'Setup'])
    expect(document.activeElement?.textContent).toBe('Close')
    expect(document.body.style.overflow).toBe('hidden')
  })

  it('marks the current secondary page with aria-current', () => {
    pathname = '/ledger'
    act(() => root.render(<TabBar />))
    openSheet()
    const current = host.querySelector('[role="dialog"] a[aria-current="page"]')
    expect(current?.getAttribute('href')).toBe('/ledger')
  })

  it('closes on Escape and returns focus to More', () => {
    openSheet()
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(more())
    expect(document.body.style.overflow).toBe('')
  })

  it('closes on an outside tap on the backdrop', () => {
    openSheet()
    const backdrop = host.querySelector('div[aria-hidden="true"].fixed') as HTMLElement
    act(() => backdrop.click())
    expect(host.querySelector('[role="dialog"]')).toBeNull()
    expect(document.activeElement).toBe(more())
  })

  it('wraps Tab focus inside the sheet', () => {
    openSheet()
    const dialog = host.querySelector('[role="dialog"]') as HTMLElement
    const controls = Array.from(dialog.querySelectorAll<HTMLElement>('a, button'))
    act(() => controls[controls.length - 1]?.focus())
    act(() => {
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab' }))
    })
    expect(document.activeElement).toBe(controls[0])
  })

  it('closes when the viewport grows to the desktop sidebar width', () => {
    openSheet()
    wide = true
    act(() => wideListener?.())
    expect(host.querySelector('[role="dialog"]')).toBeNull()
  })
})
