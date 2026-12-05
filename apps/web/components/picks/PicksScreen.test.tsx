// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../../lib/api'
import type { PlayerPicks } from '../../lib/picks'
import { PicksScreen } from './PicksScreen'

const state = vi.hoisted(() => ({
  wallet: { status: 'connected', accountId: '0.0.5' } as { status: string; accountId?: string },
}))
const api = vi.hoisted(() => ({ getPlayerPicks: vi.fn() }))

vi.mock('../../lib/wallet', () => ({
  subscribeWallet: (listener: (s: unknown) => void) => {
    listener(state.wallet)
    return () => {}
  },
}))
vi.mock('../../lib/picks', () => ({ getPlayerPicks: api.getPlayerPicks }))

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ROUND_WON = 'r-2026-12-05T10:05Z'
const ROUND_OPEN = 'r-2026-12-05T10:00Z'
const REFUND = '0.0.7000@1764929200.000000000'

const DATA: PlayerPicks = {
  account: '0.0.5',
  picks: [
    {
      roundId: ROUND_WON,
      choice: 'UP',
      outcome: 'player_beats_ghost',
      paymentTx: '0.0.5@1764929110.000000000',
      refundTx: REFUND,
      paidAt: '2026-12-05T10:05:12Z',
      ref: null,
    },
    {
      roundId: ROUND_OPEN,
      choice: 'DOWN',
      outcome: null,
      paymentTx: '0.0.5@1764928810.000000000',
      refundTx: null,
      paidAt: null,
      ref: null,
    },
  ],
  totals: { picks: 2, wins: 1, losses: 0, refundedTinybar: '50000000', paidTinybar: '100000000' },
}

let container: HTMLDivElement
let root: Root

beforeEach(() => {
  state.wallet = { status: 'connected', accountId: '0.0.5' }
  api.getPlayerPicks.mockReset()
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

async function render(): Promise<HTMLElement> {
  await act(async () => {
    root.render(<PicksScreen />)
  })
  return container
}

function text(el: HTMLElement): string {
  return el.textContent ?? ''
}

describe('PicksScreen', () => {
  it('asks for a wallet and links to /connect when no wallet is connected', async () => {
    state.wallet = { status: 'disconnected' }
    const el = await render()
    expect(api.getPlayerPicks).not.toHaveBeenCalled()
    expect(text(el)).toContain('Connect a wallet to see your picks')
    expect(el.querySelector('a[href="/connect"]')).not.toBeNull()
  })

  it('shows a loading line while the picks load', async () => {
    api.getPlayerPicks.mockReturnValue(new Promise(() => {}))
    const el = await render()
    expect(text(el)).toContain('Loading your picks.')
    expect(api.getPlayerPicks).toHaveBeenCalledWith('0.0.5')
  })

  it('shows the API message and hint, and Try again asks once more', async () => {
    api.getPlayerPicks.mockRejectedValueOnce(
      new ApiError({ status: 503, code: 'UPSTREAM_UNAVAILABLE', message: 'Could not reach the API.', hint: 'Retry soon.', body: null }),
    )
    const el = await render()
    const alert = el.querySelector('[role="alert"]')
    expect(alert?.textContent).toContain('Could not reach the API.')
    expect(alert?.textContent).toContain('Retry soon.')

    api.getPlayerPicks.mockResolvedValueOnce(DATA)
    const retry = [...el.querySelectorAll('button')].find((b) => b.textContent === 'Try again')
    expect(retry).toBeDefined()
    await act(async () => {
      retry?.click()
    })
    expect(api.getPlayerPicks).toHaveBeenCalledTimes(2)
    expect(text(el)).toContain('Picks')
  })

  it('shows the empty state with a link to the dashboard and zero totals', async () => {
    api.getPlayerPicks.mockResolvedValueOnce({
      account: '0.0.5',
      picks: [],
      totals: { picks: 0, wins: 0, losses: 0, refundedTinybar: '0', paidTinybar: '0' },
    })
    const el = await render()
    expect(text(el)).toContain('No picks yet')
    expect(el.querySelector('a[href="/app"]')).not.toBeNull()
    expect(el.querySelector('table')).toBeNull()
    expect(text(el)).toContain('0 HBAR')
  })

  it('shows totals with n, a table and cards that link each round and its refund', async () => {
    api.getPlayerPicks.mockResolvedValueOnce(DATA)
    const el = await render()

    const totals = el.querySelector('[aria-label="Totals"]')
    expect(totals?.textContent).toContain('0.5 HBAR')
    expect(totals?.textContent).toContain('1 HBAR')
    expect(totals?.textContent).toContain('n = 2')
    expect(text(el)).toMatch(/Data as of \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC/)

    const table = el.querySelector('table')
    expect(table).not.toBeNull()
    expect(table?.querySelector(`a[href="/reveal/${encodeURIComponent(ROUND_WON)}"]`)).not.toBeNull()
    expect(table?.querySelector(`a[href="/verify/${encodeURIComponent(ROUND_WON)}"]`)).not.toBeNull()
    expect(table?.textContent).toContain('Won')
    expect(table?.textContent).toContain('Awaiting result')
    expect(el.querySelectorAll('a[href^="https://hashscan.io/testnet/transaction/"]').length).toBe(2)

    const cards = el.querySelector('ul[aria-label="Your picks, newest first"]')
    expect(cards?.querySelectorAll('li').length).toBe(2)
    expect(cards?.querySelector(`a[href="/reveal/${encodeURIComponent(ROUND_OPEN)}"]`)).not.toBeNull()
  })

  it('says how many picks are listed when the totals cover more', async () => {
    api.getPlayerPicks.mockResolvedValueOnce({ ...DATA, totals: { ...DATA.totals, picks: 150 } })
    const el = await render()
    expect(text(el)).toContain('Showing the newest 2 of 150 picks.')
  })
})
