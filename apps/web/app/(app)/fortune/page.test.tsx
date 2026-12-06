// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({
  server: false,
  mock: false,
  walletConnectProjectId: '',
  account: null as string | null,
}))

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => {} }) }))
vi.mock('@/lib/env', () => ({
  env: {
    get useMock() {
      return state.mock
    },
    get walletConnectProjectId() {
      return state.walletConnectProjectId
    },
  },
}))
vi.mock('@/lib/pay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/pay')>()),
  get SERVER_PAYER_FALLBACK() {
    return state.server
  },
}))
vi.mock('@/lib/wallet', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/wallet')>()),
  subscribeWallet: (listener: (w: unknown) => void) => {
    listener(state.account ? { status: 'connected', accountId: state.account } : { status: 'disconnected' })
    return () => {}
  },
}))

import FortunePage from './page'

let host: HTMLDivElement
let root: Root

function render() {
  act(() => root.render(<FortunePage />))
}

function buyButton(): HTMLButtonElement | null {
  return [...host.querySelectorAll('button')].find((b) => b.textContent?.includes('Buy a fortune')) ?? null
}

beforeEach(() => {
  state.server = false
  state.mock = false
  state.walletConnectProjectId = ''
  state.account = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

describe('/fortune page', () => {
  it('disables Buy and says wallet connect is not set up when no project ID and no server payer', () => {
    render()
    expect(host.textContent).toContain('not set up on this deployment')
    expect(buyButton()?.disabled).toBe(true)
    expect(buyButton()?.getAttribute('aria-describedby')).toBe('buy-reason')
  })

  it('enables Buy with a wallet project ID and asks the player to connect first', () => {
    state.walletConnectProjectId = 'project'
    render()
    expect(buyButton()?.disabled).toBe(false)
    expect(host.querySelector('a[href="/connect"]')).not.toBeNull()
  })

  it('enables a mock purchase without requesting a wallet', () => {
    state.mock = true
    render()
    expect(buyButton()?.disabled).toBe(false)
    expect(host.textContent).toContain('This mock purchase uses no HBAR.')
    expect(host.querySelector('a[href="/connect"]')).toBeNull()
  })

  it('enables Buy in server payer mode without a project ID and says the server pays', () => {
    state.server = true
    render()
    expect(buyButton()?.disabled).toBe(false)
    expect(host.textContent).toContain('by the server payer')
    expect(host.textContent).not.toContain('from your wallet')
    expect(host.textContent).toContain('The server pays the fee.')
  })

  it('passes the connected account to the buy panel and names it as the payer', () => {
    state.walletConnectProjectId = 'project'
    state.account = '0.0.4242'
    render()
    expect(host.textContent).toContain('Paying from')
    expect(host.textContent).toContain('0.0.4242')
    expect(host.textContent).toContain('HashPack asks you to approve the fee.')
  })
})
