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
    expect(host.querySelector('dialog')).toBeNull()
  })

  it('opens a modal sheet listing the four secondary pages and focuses its first control', () => {
    openSheet()
    const dialog = host.querySelector('dialog') as HTMLDialogElement
    expect(dialog.open).toBe(true)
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
    const current = host.querySelector('dialog a[aria-current="page"]')
    expect(current?.getAttribute('href')).toBe('/ledger')
  })

  it('closes on Escape and returns focus to More', () => {
    openSheet()
    act(() => {
      host.querySelector('dialog')?.dispatchEvent(new Event('cancel', { cancelable: true }))
    })
    expect(host.querySelector('dialog')).toBeNull()
    expect(document.activeElement).toBe(more())
    expect(document.body.style.overflow).toBe('')
  })

  it('closes on an outside tap on the backdrop', () => {
    openSheet()
    act(() => host.querySelector('dialog')?.click())
    expect(host.querySelector('dialog')).toBeNull()
    expect(document.activeElement).toBe(more())
  })

  it('closes when the current path changes', () => {
    openSheet()
    pathname = '/ledger'
    act(() => root.render(<TabBar />))
    expect(host.querySelector('dialog')).toBeNull()
    expect(document.body.style.overflow).toBe('')
  })

  it('closes when the viewport grows to the desktop sidebar width', () => {
    openSheet()
    wide = true
    act(() => wideListener?.())
    expect(host.querySelector('dialog')).toBeNull()
  })
})
