// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mockRound } from '@/lib/mock'
import type { Round } from '@/lib/api.types'

const route = vi.hoisted(() => ({ id: '' }))

vi.mock('next/navigation', () => ({ useParams: () => route }))
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getRound: vi.fn(),
}))
vi.mock('@/lib/wallet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/wallet')>()),
  subscribeWallet: (listener: (s: { status: 'disconnected' }) => void) => {
    listener({ status: 'disconnected' })
    return () => {}
  },
}))

import { ApiError, getRound } from '@/lib/api'
import RevealPage from './page'

const getRoundMock = vi.mocked(getRound)
const ROUND_ID = 'r-2026-12-05T10:40Z'
const encoded = 'r-2026-12-05T10%3A40Z'

let host: HTMLDivElement
let root: Root

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

function render() {
  act(() => root.render(<RevealPage />))
}

beforeEach(() => {
  getRoundMock.mockReset()
  route.id = encoded
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

describe('/reveal/[id] page', () => {
  it('decodes the round ID from the route before calling the API', async () => {
    getRoundMock.mockResolvedValue(mockRound(ROUND_ID) as Round)
    render()
    await flush()
    expect(getRoundMock).toHaveBeenCalledWith(ROUND_ID)
    expect(getRoundMock).not.toHaveBeenCalledWith(encoded)
    expect(host.textContent).toContain(`Round ${ROUND_ID}`)
  })

  it('shows the loading text until the round arrives', async () => {
    getRoundMock.mockReturnValue(new Promise(() => {}))
    render()
    await flush()
    expect(host.textContent).toContain('Loading the round.')
  })

  it('shows the API message for a round that does not exist and stops polling', async () => {
    vi.useFakeTimers()
    getRoundMock.mockRejectedValue(
      new ApiError({ status: 404, code: 'ROUND_NOT_FOUND', message: 'No round r-2026-12-05T10:40Z.', hint: 'Check the ID.', body: null }),
    )
    render()
    await flush()
    expect(host.textContent).toContain('No round r-2026-12-05T10:40Z. Check the ID.')
    expect(host.textContent).not.toContain('Loading the round.')
    await act(async () => {
      vi.advanceTimersByTime(60_000)
    })
    expect(getRoundMock).toHaveBeenCalledTimes(1)
  })

  it('shows a retry message and polls again when the API fails', async () => {
    vi.useFakeTimers()
    getRoundMock.mockRejectedValue(new Error('network down'))
    render()
    await flush()
    expect(host.textContent).toContain('Could not load the round. Try again.')
    await act(async () => {
      vi.advanceTimersByTime(5000)
    })
    expect(getRoundMock).toHaveBeenCalledTimes(2)
  })
})
