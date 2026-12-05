// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

import AppError from './error'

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

describe('app error page', () => {
  it('renders inside the app shell with a Try again button that calls reset', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const reset = vi.fn()
    act(() => root.render(<AppError error={new Error('boom')} reset={reset} />))
    expect(host.querySelector('h1')?.textContent).toBe('Something went wrong.')
    expect(host.querySelector('main')).toBeNull()
    const retry = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Try again') as HTMLButtonElement
    act(() => retry.click())
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
