// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./globals.css', () => ({}))

import GlobalError from './global-error'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('global error page', () => {
  it('renders its own document with an h1, the main landmark and links home', () => {
    const html = renderToStaticMarkup(<GlobalError error={new Error('boom')} reset={() => {}} />)
    expect(html).toContain('<h1')
    expect(html).toContain('id="main"')
    expect(html).toContain('href="/"')
  })

  it('Try again calls reset', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reset = vi.fn()
    act(() => root.render(<GlobalError error={new Error('boom')} reset={reset} />))
    const retry = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Try again') as HTMLButtonElement
    act(() => retry.click())
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
