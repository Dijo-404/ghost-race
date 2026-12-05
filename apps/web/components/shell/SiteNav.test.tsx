// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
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
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    await flush()
    expect(host.querySelector('#site-menu')).toBeNull()
    expect(document.body.style.overflow).toBe('')
  })
})
