// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { PlayerPicks } from '@/lib/picks'
import { MyPicks } from './MyPicks'

const api = vi.hoisted(() => ({ getPlayerPicks: vi.fn() }))
vi.mock('@/lib/picks', () => ({ getPlayerPicks: api.getPlayerPicks }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const pick = (n: number, outcome: PlayerPicks['picks'][number]['outcome']) => ({
  roundId: `r-2026-12-05T10:${String(n).padStart(2, '0')}Z`,
  choice: 'UP' as const,
  outcome,
  paymentTx: `0.0.5@${n}.000000000`,
  refundTx: null,
  paidAt: '2026-12-05T10:00:00Z',
  ref: null,
})

const DATA: PlayerPicks = {
  account: '0.0.5',
  totals: { picks: 4, wins: 1, losses: 2, refundedTinybar: '0', paidTinybar: '200000000' },
  picks: [pick(40, null), pick(35, 'player_beats_ghost'), pick(30, 'ghost_wins'), pick(25, 'late')],
} as unknown as PlayerPicks

let host: HTMLDivElement
let root: Root

async function mount(account: string | null) {
  await act(async () => {
    root.render(<MyPicks account={account} />)
  })
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

beforeEach(() => {
  api.getPlayerPicks.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('MyPicks on the dashboard', () => {
  it('asks for a wallet and does not call the API when no account is connected', async () => {
    await mount(null)
    expect(host.textContent).toContain('Connect a wallet to see your picks.')
    expect(api.getPlayerPicks).not.toHaveBeenCalled()
  })

  it('shows the totals with n and the three newest picks with their outcomes', async () => {
    api.getPlayerPicks.mockResolvedValue(DATA)
    await mount('0.0.5')
    expect(api.getPlayerPicks).toHaveBeenCalledWith('0.0.5')
    expect(host.textContent).toContain('n = 4 · 1 won · 2 lost')
    const items = [...host.querySelectorAll('ul li')]
    expect(items).toHaveLength(3)
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining('r-2026-12-05T10:40Z'),
      expect.stringContaining('Won'),
      expect.stringContaining('Lost'),
    ])
    expect(host.querySelector('a[href="/picks"]')?.textContent).toBe('Open my picks')
  })

  it('says there are no picks yet when the account has none', async () => {
    api.getPlayerPicks.mockResolvedValue({ ...DATA, totals: { ...DATA.totals, picks: 0 }, picks: [] })
    await mount('0.0.5')
    expect(host.textContent).toContain('No picks yet.')
  })

  it('says the picks could not load and links to the picks page to retry', async () => {
    api.getPlayerPicks.mockRejectedValue(new Error('down'))
    await mount('0.0.5')
    expect(host.textContent).toContain('Could not load your picks.')
    expect(host.querySelector('a[href="/picks"]')).not.toBeNull()
  })
})
