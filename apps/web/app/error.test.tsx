// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const refresh = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

import ErrorPage from './error'

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  refresh.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.restoreAllMocks()
})

describe('root error page', () => {
  it('renders an h1 inside the main landmark with links home and to the app', () => {
    act(() => root.render(<ErrorPage error={new Error('boom')} reset={() => {}} />))
    expect(host.querySelector('h1')?.textContent).toBe('Something went wrong.')
    expect(host.querySelector('main#main')).not.toBeNull()
    expect(host.querySelector('a[href="/"]')).not.toBeNull()
  })

  it('logs the error and Try again refreshes the route and calls reset', () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const reset = vi.fn()
    const error = new Error('boom')
    act(() => root.render(<ErrorPage error={error} reset={reset} />))
    expect(log).toHaveBeenCalledWith(error)
    const retry = Array.from(host.querySelectorAll('button')).find((b) => b.textContent === 'Try again') as HTMLButtonElement
    act(() => retry.click())
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(reset).toHaveBeenCalledTimes(1)
  })
})
