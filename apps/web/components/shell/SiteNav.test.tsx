// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SiteNav } from './SiteNav'

let host: HTMLDivElement
let root: Root

const flush = () => act(async () => {})
const toggle = () => host.querySelector('button[aria-controls="site-menu"]') as HTMLButtonElement

beforeEach(async () => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () => root.render(<SiteNav />))
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.style.overflow = ''
})

describe('SiteNav mobile menu', () => {
  it('locks page scroll while open and restores it on close', async () => {
    await act(async () => toggle().click())
    await flush()
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(document.body.style.overflow).toBe('hidden')

    await act(async () => toggle().click())
    await flush()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(document.body.style.overflow).toBe('')
  })

  it('closes on Escape and releases the scroll lock', async () => {
    await act(async () => toggle().click())
    await flush()
    host.querySelector<HTMLElement>('#site-menu a')?.focus()
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    await flush()
    expect(host.querySelector('#site-menu')).toBeNull()
    expect(document.body.style.overflow).toBe('')
    expect(document.activeElement).toBe(toggle())
  })

  it('closes when keyboard focus leaves the header', () => {
    const outside = document.body.appendChild(document.createElement('button'))
    try {
      act(() => toggle().click())
      host.querySelector<HTMLElement>('#site-menu a')?.focus()
      act(() => outside.focus())
      expect(host.querySelector('#site-menu')).toBeNull()
      expect(document.body.style.overflow).toBe('')
    } finally {
      outside.remove()
    }
  })
})

describe('SiteNav resize', () => {
  it('closes the phone panel and releases the body scroll lock when the viewport reaches tablet width', () => {
    let wide: (() => void) | null = null
    let matches = false
    window.matchMedia = vi.fn(() => ({
      get matches() {
        return matches
      },
      addEventListener: (_: string, fn: () => void) => {
        wide = fn
      },
      removeEventListener: () => {
        wide = null
      },
    })) as unknown as typeof window.matchMedia
    act(() => root.render(<SiteNav />))
    const toggle = host.querySelector('button[aria-controls="site-menu"]') as HTMLButtonElement
    act(() => toggle.click())
    expect(document.body.style.overflow).toBe('hidden')
    matches = true
    act(() => wide?.())
    expect(host.querySelector('#site-menu')).toBeNull()
    expect(document.body.style.overflow).toBe('')
  })
})
