// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockCurrentRound, mockFortune } from '@/lib/mock'

const route = vi.hoisted(() => ({ id: '' }))

vi.mock('next/navigation', () => ({ useParams: () => route }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getFortune: vi.fn(),
  getCurrentRound: vi.fn(),
}))

import { ApiError, getCurrentRound, getFortune } from '@/lib/api'
import FortuneCookiePage from './page'

const getFortuneMock = vi.mocked(getFortune)
const getCurrentRoundMock = vi.mocked(getCurrentRound)
const FORTUNE_ID = 'f-2b3c4d5e'

let host: HTMLDivElement
let root: Root

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function render() {
  act(() => root.render(<FortuneCookiePage />))
}

beforeEach(() => {
  getFortuneMock.mockReset()
  getCurrentRoundMock.mockReset()
  getCurrentRoundMock.mockResolvedValue(mockCurrentRound('racing'))
  route.id = 'f-%32b3c4d5e'
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('/fortune/[id] page', () => {
  it('decodes the fortune ID from the route before calling the API', async () => {
    getFortuneMock.mockResolvedValue(mockFortune(FORTUNE_ID)!)
    render()
    await flush()
    expect(getFortuneMock).toHaveBeenCalledWith(FORTUNE_ID)
    expect(getFortuneMock).not.toHaveBeenCalledWith('f-%32b3c4d5e')
  })

  it('shows the loading text until the fortune arrives', async () => {
    getFortuneMock.mockReturnValue(new Promise(() => {}))
    render()
    await flush()
    expect(host.textContent).toContain('Loading the fortune.')
  })

  it('shows the API message for a fortune that does not exist and stops polling', async () => {
    vi.useFakeTimers()
    getFortuneMock.mockRejectedValue(
      new ApiError({ status: 404, code: 'FORTUNE_NOT_FOUND', message: 'No fortune f-2b3c4d5e.', hint: 'Check the link.', body: null }),
    )
    render()
    await flush()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('No fortune f-2b3c4d5e. Check the link.')
    expect(host.textContent).not.toContain('Loading the fortune.')
    expect(host.querySelector('a[href="/fortune"]')?.textContent).toBe('Buy a fortune')
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(getFortuneMock).toHaveBeenCalledTimes(1)
  })

  it('keeps polling on a 404 that is not FORTUNE_NOT_FOUND', async () => {
    vi.useFakeTimers()
    getFortuneMock.mockRejectedValue(new ApiError({ status: 404, code: 'NOT_FOUND', message: 'No route.', hint: 'Try again.', body: null }))
    render()
    await flush()
    await act(async () => {
      vi.advanceTimersByTime(10_000)
    })
    expect(getFortuneMock).toHaveBeenCalledTimes(2)
  })

  it('shows a retry message and calls again when the API fails', async () => {
    vi.useFakeTimers()
    getFortuneMock.mockRejectedValue(new Error('network down'))
    render()
    await flush()
    expect(host.querySelector('[role="alert"]')?.textContent).toBe('Could not load the fortune. Try again in a few seconds.')
    await act(async () => {
      vi.advanceTimersByTime(10_000)
    })
    expect(getFortuneMock).toHaveBeenCalledTimes(2)
  })
})
