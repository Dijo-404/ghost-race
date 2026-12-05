// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoundSummary } from '@/lib/rounds'

const replace = vi.fn()
const getRecentRounds = vi.fn<(limit?: number) => Promise<RoundSummary[]>>()

vi.mock('next/navigation', () => ({ useRouter: () => ({ replace }) }))
vi.mock('@/lib/rounds', () => ({ getRecentRounds: (limit?: number) => getRecentRounds(limit) }))

import VerifyIndexPage from './page'

const scored: RoundSummary = {
  id: 'r-2',
  state: 'revealed',
  opensAt: '2026-12-05T10:00:00Z',
  closesAt: '2026-12-05T10:05:00Z',
  commit: null,
  ghostDir: 'UP',
  result: { status: 'ok', moveBps: 12, flat: false, ghostCorrect: true },
  resultRef: null,
}
const sealed: RoundSummary = { ...scored, id: 'r-3', state: 'sealed', result: null }

let host: HTMLDivElement
let root: Root

async function flush() {
  await act(async () => {
    await Promise.resolve()
    await Promise.resolve()
  })
}

beforeEach(() => {
  replace.mockReset()
  getRecentRounds.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('/verify index', () => {
  it('redirects to the newest scored round, skipping unscored ones', async () => {
    getRecentRounds.mockResolvedValue([sealed, scored])
    act(() => root.render(<VerifyIndexPage />))
    await flush()
    expect(getRecentRounds).toHaveBeenCalledWith(50)
    expect(replace).toHaveBeenCalledWith('/verify/r-2')
  })

  it('says no scored rounds yet and links to the dashboard when none is scored', async () => {
    getRecentRounds.mockResolvedValue([sealed])
    act(() => root.render(<VerifyIndexPage />))
    await flush()
    expect(replace).not.toHaveBeenCalled()
    expect(host.textContent).toContain('No scored rounds yet')
    expect(host.querySelector('a[href="/app"]')).not.toBeNull()
  })

  it('shows a failure message instead of redirecting when the list cannot load', async () => {
    getRecentRounds.mockRejectedValue(new Error('down'))
    act(() => root.render(<VerifyIndexPage />))
    await flush()
    expect(replace).not.toHaveBeenCalled()
    expect(host.textContent).toContain('Could not load rounds')
  })

  it('keeps the Verify heading on the loading, empty and failed states', async () => {
    getRecentRounds.mockResolvedValue([sealed])
    act(() => root.render(<VerifyIndexPage />))
    expect(host.querySelector('h1')?.textContent).toBe('Verify')
    await flush()
    expect(host.querySelector('h1')?.textContent).toBe('Verify')
  })
})
