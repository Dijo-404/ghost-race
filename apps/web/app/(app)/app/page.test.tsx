// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrentRound, PickResponse, Prices } from '@/lib/api.types'
import type { Panels } from '@/lib/dashboard'
import { payEntry } from '@/lib/pay'
import { MOCK_PLAYER } from '@/components/race/state'

const wallet = vi.hoisted(() => ({
  session: null as { accountId: string } | null,
  listeners: new Set<(s: unknown) => void>(),
}))

const flags = vi.hoisted(() => ({ walletConnectProjectId: '', devPlayerAccount: '', useMock: false }))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))
vi.mock('@/lib/env', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/env')>()
  return { ...real, env: new Proxy(real.env, { get: (target, key: string) => (key in flags ? flags[key as keyof typeof flags] : Reflect.get(target, key)) }) }
})
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  getCurrentRound: vi.fn(),
  getPrices: vi.fn(),
}))
vi.mock('@/lib/dashboard', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/dashboard')>()),
  loadPanels: vi.fn(),
}))
vi.mock('@/lib/pay', () => ({ payEntry: vi.fn() }))
vi.mock('@/lib/wallet', () => ({
  subscribeWallet: (listener: (s: unknown) => void) => {
    wallet.listeners.add(listener)
    return () => wallet.listeners.delete(listener)
  },
  getWalletSession: () => wallet.session,
  connectWallet: vi.fn(() => Promise.reject(new Error('no wallet'))),
}))

import { getCurrentRound, getPrices } from '@/lib/api'
import { loadPanels } from '@/lib/dashboard'
import { connectWallet } from '@/lib/wallet'
import AppPage from './page'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const ROUND_ID = 'r-2026-12-05T10:55Z'

function round(state: CurrentRound['state'] = 'entry'): CurrentRound {
  return {
    id: ROUND_ID,
    state,
    opensAt: '2026-12-05T10:55:00Z',
    entryClosesAt: '2026-12-05T10:56:00Z',
    closesAt: '2026-12-05T11:00:00Z',
    entryFeeTinybar: '50000000',
    commit: null,
    openQuote: null,
    serverTime: '2026-12-05T10:55:12Z',
  }
}

const PANELS: Panels = {
  loadedAt: 0,
  api: 'operational',
  ghost: true,
  settlement: true,
  stats: null,
  ledger: null,
  recent: [],
}

let host: HTMLDivElement
let root: Root

async function settle() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0))
  })
}

function setSession(accountId: string | null) {
  wallet.session = accountId ? { accountId } : null
  act(() => {
    for (const listener of wallet.listeners) {
      listener(accountId ? { status: 'connected', accountId } : { status: 'disconnected' })
    }
  })
}

function button(label: string): HTMLButtonElement {
  const found = [...host.querySelectorAll('button')].find((b) => b.textContent?.trim() === label)
  if (!found) throw new Error(`no ${label} button`)
  return found
}

async function clickUp() {
  await act(async () => {
    button('UP').click()
  })
}

async function mount(current: CurrentRound = round()) {
  vi.mocked(getCurrentRound).mockResolvedValue(current)
  act(() => root.render(<AppPage />))
  await settle()
}

beforeEach(() => {
  wallet.session = null
  flags.walletConnectProjectId = ''
  flags.devPlayerAccount = ''
  flags.useMock = false
  sessionStorage.clear()
  vi.mocked(getPrices).mockResolvedValue({ samples: [] } as unknown as Prices)
  vi.mocked(loadPanels).mockResolvedValue(PANELS)
  vi.mocked(payEntry).mockReset()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('dashboard with no wallet connected', () => {
  it('shows the sign-in prompt linking to /connect and no account or picks data', async () => {
    await mount()
    expect(host.textContent).toContain('Connect a wallet to see your picks.')
    expect(host.querySelector('a[href="/connect"]')?.textContent).toBe('Sign in')
    expect(host.textContent).not.toContain('Open my picks')
    expect(host.textContent).not.toMatch(/Account 0\.0\./)
  })

  it('refuses a pick without paying and asks for a wallet', async () => {
    await mount()
    await clickUp()
    expect(payEntry).not.toHaveBeenCalled()
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('No player account.')
    expect(host.querySelector('a[href="/onboarding"]')).not.toBeNull()
  })
})

describe('dashboard with a wallet connected', () => {
  it('shows the account and links to the picks page', async () => {
    await mount()
    setSession('0.0.111')
    await settle()
    expect(host.textContent).toContain('Account 0.0.111')
    expect(host.querySelector('a[href="/picks"]')?.textContent).toBe('Open my picks')
    expect(host.querySelector('a[href="/connect"]')).toBeNull()
  })

  it('moves a pick through picking, placed, and entry closed', async () => {
    await mount()
    setSession('0.0.111')
    await settle()
    expect(host.textContent).not.toContain('Pick received')

    let finish: (r: PickResponse) => void = () => {}
    vi.mocked(payEntry).mockImplementation(
      (_round, _body, onState) =>
        new Promise<PickResponse>((resolve) => {
          onState?.({ step: 'signing', message: null })
          finish = resolve
        }),
    )
    await clickUp()
    expect(host.textContent).toContain('Confirm the payment in HashPack.')
    expect(button('UP').disabled).toBe(true)

    await act(async () => {
      finish({} as PickResponse)
    })
    expect(host.textContent).toContain('Pick received, settling.')
    expect(button('UP').disabled).toBe(true)
  })

  it('says entry is closed with no pick when the round is racing', async () => {
    await mount(round('racing'))
    setSession('0.0.111')
    await settle()
    expect(host.textContent).toContain('Entry is closed. The race is running.')
    expect(button('UP').disabled).toBe(true)
  })

  it('drops the pick when the account changes, so account B never sees account A pick', async () => {
    await mount()
    vi.mocked(payEntry).mockResolvedValue({} as PickResponse)
    setSession('0.0.111')
    await settle()
    await clickUp()
    expect(host.textContent).toContain('Pick received, settling.')

    setSession('0.0.222')
    await settle()
    expect(host.textContent).not.toContain('Pick received')
    expect(host.textContent).toContain('Account 0.0.222')
    expect(button('UP').disabled).toBe(false)
  })

  it('drops the pick when the wallet disconnects', async () => {
    await mount()
    vi.mocked(payEntry).mockResolvedValue({} as PickResponse)
    setSession('0.0.111')
    await settle()
    await clickUp()
    setSession(null)
    await settle()
    expect(host.textContent).not.toContain('Pick received')
    expect(host.textContent).toContain('Connect a wallet to see your picks.')
  })

  it('shows the pick only to the account that paid, when account A pick lands after the switch', async () => {
    await mount()
    setSession('0.0.111')
    await settle()
    let finish: () => void = () => {}
    vi.mocked(payEntry).mockImplementation(
      (_round, _body, onState) =>
        new Promise<PickResponse>((resolve) => {
          onState?.({ step: 'settling', message: null })
          finish = () => resolve({} as PickResponse)
        }),
    )
    await clickUp()
    setSession('0.0.222')
    await settle()
    await act(async () => finish())
    expect(host.textContent).not.toContain('Pick received')
    expect(button('UP').disabled).toBe(false)

    setSession('0.0.111')
    await settle()
    expect(host.textContent).toContain('Pick received, settling.')
    expect(button('UP').disabled).toBe(true)
  })

  it('keeps the paid lock for account A through A to B to A, and B never sees it', async () => {
    await mount()
    setSession('0.0.111')
    await settle()
    vi.mocked(payEntry).mockImplementation(async (_round, _body, onState) => {
      onState?.({ step: 'settling', message: null })
      onState?.({ step: 'failed', message: 'Do not pay again, check HashPack first.' })
      throw new Error('unconfirmed')
    })
    await clickUp()
    setSession('0.0.222')
    await settle()
    expect(host.textContent).not.toContain('Do not pay again')
    expect(button('UP').disabled).toBe(false)

    setSession('0.0.111')
    await settle()
    expect(host.textContent).toContain('Do not pay again, check HashPack first.')
    expect(button('UP').disabled).toBe(true)
  })

  it('keeps the paid lock for account A across a page reload', async () => {
    await mount()
    setSession('0.0.111')
    await settle()
    vi.mocked(payEntry).mockImplementation(async (_round, _body, onState) => {
      onState?.({ step: 'settling', message: null })
      onState?.({ step: 'failed', message: 'Do not pay again, check HashPack first.' })
      throw new Error('unconfirmed')
    })
    await clickUp()
    act(() => root.unmount())
    root = createRoot(host)
    wallet.session = { accountId: '0.0.111' }
    await mount()
    expect(host.textContent).toContain('Do not pay again, check HashPack first.')
    expect(button('UP').disabled).toBe(true)
  })

  it('keeps an in-flight pick off the disconnected view and files its result under the account that paid', async () => {
    await mount()
    setSession('0.0.111')
    await settle()
    let finish: () => void = () => {}
    vi.mocked(payEntry).mockImplementation(
      (_round, _body, onState) =>
        new Promise<PickResponse>((resolve) => {
          onState?.({ step: 'signing', message: null })
          finish = () => resolve({} as PickResponse)
        }),
    )
    await clickUp()
    setSession(null)
    await settle()
    await act(async () => finish())
    expect(host.textContent).not.toContain('Pick received')
    setSession('0.0.111')
    await settle()
    expect(host.textContent).toContain('Pick received, settling.')
  })

  it('shows sending and keeps UP disabled while the first pick waits for the wallet to connect', async () => {
    flags.walletConnectProjectId = 'wc-test'
    await mount()
    let connected: (s: { accountId: string }) => void = () => {}
    vi.mocked(connectWallet).mockImplementationOnce(() => new Promise((resolve) => (connected = resolve)))
    vi.mocked(payEntry).mockResolvedValue({} as PickResponse)
    await clickUp()
    setSession('0.0.111')
    await settle()
    expect(host.textContent).toContain('Sending your pick.')
    expect(button('UP').disabled).toBe(true)
    await act(async () => connected({ accountId: '0.0.111' }))
    await settle()
    expect(payEntry).toHaveBeenCalledWith(ROUND_ID, { choice: 'UP', player: '0.0.111' }, expect.any(Function))
    expect(host.textContent).toContain('Pick received, settling.')
    expect(button('UP').disabled).toBe(true)
  })

  it('stamps a mock-mode pick with the mock player, the same account the page compares against', async () => {
    flags.useMock = true
    await mount()
    vi.mocked(payEntry).mockResolvedValue({} as PickResponse)
    await clickUp()
    expect(payEntry).toHaveBeenCalledWith(ROUND_ID, { choice: 'UP', player: MOCK_PLAYER }, expect.any(Function))
    expect(host.textContent).toContain('Pick received, settling.')
    setSession('0.0.111')
    await settle()
    expect(host.textContent).not.toContain('Pick received')
    setSession(null)
    await settle()
    expect(host.textContent).toContain('Pick received, settling.')
  })
})
