// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEEN_KEY } from '@/lib/session'
import type { WalletState } from '@/lib/wallet'
import { FAUCET_URL } from './steps'
import { OnboardFlow } from './OnboardFlow'

const CONNECT_FAILED = "Couldn't connect HashPack. Open HashPack, approve the pairing, then try again."
const SKIP_KEY = 'ghost-race:onboard-skipped'
const STEP_KEY = 'ghost-race:onboard-step'

const wallet = vi.hoisted(() => ({
  initial: { status: 'disconnected' } as WalletState,
  onState: undefined as undefined | ((s: WalletState) => void),
  onPairing: undefined as undefined | ((uri: string) => void),
  connectWallet: vi.fn(),
}))

const env = vi.hoisted(() => ({ walletConnectProjectId: 'test-project' }))
vi.mock('@/lib/env', () => ({ env }))

const balance = vi.hoisted(() => ({ readHbarBalance: vi.fn() }))
vi.mock('@/lib/balance', () => ({ readHbarBalance: balance.readHbarBalance }))

const api = vi.hoisted(() => ({ getCurrentRound: vi.fn() }))
vi.mock('@/lib/api', () => ({ getCurrentRound: api.getCurrentRound }))

vi.mock('@/lib/wallet', () => ({
  connectWallet: wallet.connectWallet,
  subscribeWallet: (listener: (s: WalletState) => void) => {
    wallet.onState = listener
    listener(wallet.initial)
    return () => {}
  },
  subscribePairing: (listener: (uri: string) => void) => {
    wallet.onPairing = listener
    return () => {}
  },
}))

vi.mock('next/link', async () => {
  const { createElement } = await import('react')
  return {
    default: (props: { href: string; children?: unknown; [key: string]: unknown }) =>
      createElement('a', props as Record<string, unknown>, props.children as never),
  }
})

let host: HTMLDivElement
let root: Root

const flush = () => act(async () => {})
const byText = (text: string) =>
  [...host.querySelectorAll('button, a')].find((el) => el.textContent?.startsWith(text)) as HTMLElement | undefined
const headingTitle = () => host.querySelector('section h2, h2:not(nav h2)')?.textContent
const railStates = () => [...host.querySelectorAll('nav li')].map((li) => li.lastElementChild?.textContent)
const click = async (el: HTMLElement | undefined) => {
  await act(async () => el?.click())
  await flush()
}
async function render() {
  await act(async () => root.render(<OnboardFlow />))
  await flush()
}
const emit = async (state: WalletState) => {
  await act(async () => wallet.onState?.(state))
  await flush()
}
const SESSION = { status: 'connected', accountId: '0.0.1234' } as WalletState

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  wallet.initial = { status: 'disconnected' }
  env.walletConnectProjectId = 'test-project'
  wallet.connectWallet.mockReset()
  balance.readHbarBalance.mockReset()
  balance.readHbarBalance.mockResolvedValue({ state: 'missing' })
  api.getCurrentRound.mockReset()
  api.getCurrentRound.mockResolvedValue(null)
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  sessionStorage.clear()
  localStorage.clear()
})

describe('OnboardFlow', () => {
  it('renders the progress rail with connect first and the connect step on a fresh visit', () => {
    const html = renderToString(<OnboardFlow />)
    expect(html).toContain('Connect wallet')
    expect(html).toContain('Get testnet HBAR')
    expect(html).toContain('First pick')
    expect(html).toMatch(/aria-current="step"[^>]*>.*Connect wallet/)
    expect(html).toMatch(/<a [^>]*href="\/app"[^>]*>Skip setup<\/a>/)
  })

  it('marks the connect step current on a fresh visit', async () => {
    await render()
    expect(railStates()).toEqual(['Current', 'Next', 'Next'])
    expect(headingTitle()).toBe('Connect HashPack')
  })

  it('moves to the funding step when the wallet connects and checks the balance', async () => {
    await render()
    await emit(SESSION)
    expect(headingTitle()).toBe('Get testnet HBAR')
    expect(railStates()).toEqual(['Done', 'Current', 'Next'])
    expect(balance.readHbarBalance).toHaveBeenCalledWith('0.0.1234')
    expect(byText('Open the Hedera faucet')?.getAttribute('href')).toBe(FAUCET_URL)
  })

  it('starts at the funding step when a wallet session already exists', async () => {
    wallet.initial = SESSION
    await render()
    expect(headingTitle()).toBe('Get testnet HBAR')
    expect(host.textContent).toContain('0.0.1234')
  })

  it('moves focus to the step heading after a step change', async () => {
    await render()
    await emit(SESSION)
    expect(document.activeElement?.tagName).toBe('H2')
    expect(document.activeElement?.textContent).toBe('Get testnet HBAR')
  })

  it('disables the connect button while connecting', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onState?.({ status: 'connecting' })
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    const button = byText('Connecting') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows the exact failure text in an alert when connecting is rejected', async () => {
    wallet.connectWallet.mockRejectedValue(new Error('unreachable'))
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(CONNECT_FAILED)
  })

  it('renders the pairing URI with a link to open it', async () => {
    const uri = 'wc:abc123@2?relay-protocol=irn&symKey=k'
    wallet.connectWallet.mockImplementation(() => {
      wallet.onState?.({ status: 'connecting' })
      wallet.onPairing?.(uri)
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('code')?.textContent).toBe(uri)
    expect(byText('Open pairing link')?.getAttribute('href')).toBe(uri)
    expect(byText('Copy pairing link')).toBeDefined()
  })

  it('removes the pairing link once the connect attempt fails', async () => {
    const uri = 'wc:abc123@2?relay-protocol=irn&symKey=k'
    wallet.connectWallet.mockImplementation(async () => {
      wallet.onState?.({ status: 'connecting' })
      wallet.onPairing?.(uri)
      wallet.onState?.({ status: 'disconnected' })
      throw new Error('unreachable')
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(CONNECT_FAILED)
    expect(host.querySelector('code')).toBeNull()
    expect(byText('Open pairing link')).toBeUndefined()
  })

  it('drops the old pairing link when a new attempt starts before the first one is answered', async () => {
    const first = 'wc:first@2?relay-protocol=irn&symKey=k'
    const second = 'wc:second@2?relay-protocol=irn&symKey=k'
    wallet.connectWallet.mockImplementationOnce(() => {
      wallet.onState?.({ status: 'connecting' })
      wallet.onPairing?.(first)
      return new Promise(() => {})
    })
    wallet.connectWallet.mockImplementation(() => {
      wallet.onState?.({ status: 'connecting' })
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('code')?.textContent).toBe(first)

    await emit({ status: 'disconnected' })
    await click(byText('Connect HashPack'))
    expect(byText('Connecting')).toBeDefined()
    expect(host.querySelector('code')).toBeNull()
    expect(byText('Open pairing link')).toBeUndefined()

    await act(async () => wallet.onPairing?.(second))
    expect(host.querySelector('code')?.textContent).toBe(second)
  })

  it('ignores a failure from an earlier attempt that lands after a new attempt started', async () => {
    const first = 'wc:first@2?relay-protocol=irn&symKey=k'
    const second = 'wc:second@2?relay-protocol=irn&symKey=k'
    let failFirst!: (e: unknown) => void
    wallet.connectWallet.mockImplementationOnce(() => {
      wallet.onState?.({ status: 'connecting' })
      wallet.onPairing?.(first)
      return new Promise((_, reject) => (failFirst = reject))
    })
    wallet.connectWallet.mockImplementation(() => {
      wallet.onState?.({ status: 'connecting' })
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    await emit({ status: 'disconnected' })
    await click(byText('Connect HashPack'))
    await act(async () => wallet.onPairing?.(second))

    await act(async () => failFirst(new Error('cancelled')))
    await flush()

    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('code')?.textContent).toBe(second)
    expect(byText('Connecting')).toBeDefined()
  })

  it('shows no pairing link when the wallet is no longer connecting', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onPairing?.('wc:late@2?relay-protocol=irn&symKey=k')
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(byText('Open pairing link')).toBeUndefined()
  })

  it('ignores a pairing value that is not a wc: URI', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onPairing?.('javascript:alert(1)')
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('code')).toBeNull()
    expect(byText('Open pairing link')).toBeUndefined()
  })

  it('clears a failed connect, the pairing link and any pending attempt when Back returns to the connect step', async () => {
    const uri = 'wc:late@2?relay-protocol=irn&symKey=k'
    let finish!: () => void
    wallet.connectWallet.mockImplementationOnce(() => {
      wallet.onState?.({ status: 'connecting' })
      wallet.onPairing?.(uri)
      return new Promise<void>((_, reject) => (finish = () => reject(new Error('late'))))
    })
    await render()
    await click(byText('Connect HashPack'))
    await emit(SESSION)
    expect(headingTitle()).toBe('Get testnet HBAR')
    await click(byText('Back'))
    expect(headingTitle()).toBe('Connect HashPack')
    expect(host.querySelector('[role="alert"]')).toBeNull()
    expect(host.querySelector('code')).toBeNull()
    await act(async () => finish())
    await flush()
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('links skip to the dashboard and records the skip for the session', async () => {
    await render()
    const skip = byText('Skip setup')
    expect(skip?.getAttribute('href')).toBe('/app')
    await click(skip)
    expect(sessionStorage.getItem(SKIP_KEY)).toBe('1')
  })

  it('records a connected wallet as seen when it leaves setup from the first pick', async () => {
    wallet.initial = SESSION
    await render()
    balance.readHbarBalance.mockResolvedValue({ state: 'known', tinybar: '50000000' })
    await click(byText('I have HBAR'))
    expect(headingTitle()).toBe('Make a first pick')
    await click(byText('Go to the dashboard'))
    expect(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]')).toEqual(['0.0.1234'])
  })

  it('goes straight to first pick when the player skipped earlier in the session', async () => {
    sessionStorage.setItem(SKIP_KEY, '1')
    await render()
    expect(headingTitle()).toBe('Make a first pick')
    expect(host.textContent).toContain('You skipped wallet setup')
    expect(byText('Skip setup')).toBeUndefined()
  })

  it('offers no connect button when wallet connect is not configured, and skip still leads to the dashboard', async () => {
    env.walletConnectProjectId = ''
    await render()
    expect(byText('Connect HashPack')).toBeUndefined()
    expect(host.textContent).toContain('Wallet connect is not set up on this deployment')
    expect(byText('Skip setup')?.getAttribute('href')).toBe('/app')
    expect(wallet.connectWallet).not.toHaveBeenCalled()
  })

  it('moves to first pick only after the balance shows HBAR', async () => {
    wallet.initial = SESSION
    balance.readHbarBalance.mockResolvedValue({ state: 'known', tinybar: '50000000' })
    await render()
    await click(byText('I have HBAR'))
    expect(headingTitle()).toBe('Make a first pick')
    expect(railStates()).toEqual(['Done', 'Done', 'Current'])
    expect(sessionStorage.getItem(STEP_KEY)).toBe('play')
  })

  it('stays on the funding step and says so when the account has no HBAR', async () => {
    wallet.initial = SESSION
    balance.readHbarBalance.mockResolvedValue({ state: 'known', tinybar: '0' })
    await render()
    await click(byText('I have HBAR'))
    expect(headingTitle()).toBe('Get testnet HBAR')
    expect(host.querySelector('[role="status"]')?.textContent).toBe('Balance: 0 HBAR.')
  })

  it('says the balance is unknown, not zero, when the Mirror Node did not answer', async () => {
    wallet.initial = SESSION
    balance.readHbarBalance.mockResolvedValue({ state: 'unknown' })
    await render()
    await click(byText('I have HBAR'))
    expect(headingTitle()).toBe('Get testnet HBAR')
    expect(host.querySelector('[role="status"]')?.textContent).toContain('Balance unknown')
  })

  it('shows the countdown to the next entry window on the first pick step', async () => {
    sessionStorage.setItem(SKIP_KEY, '1')
    const serverTime = new Date().toISOString()
    const opensAt = new Date(Date.now() + 150_000).toISOString()
    api.getCurrentRound.mockResolvedValue({ state: 'sealed', opensAt, serverTime })
    await render()
    await flush()
    expect(host.querySelector('[role="status"]')?.textContent).toMatch(/^The next entry window opens in 2:(30|31)\.$/)
  })

  it('says an entry window is open when the round is in entry', async () => {
    sessionStorage.setItem(SKIP_KEY, '1')
    api.getCurrentRound.mockResolvedValue({ state: 'entry', opensAt: '2026-12-05T10:00:00Z', serverTime: '2026-12-05T10:00:00Z' })
    await render()
    await flush()
    expect(host.querySelector('[role="status"]')?.textContent).toBe('An entry window is open now.')
  })

  it('marks the steps passed by a skip as skipped, not done', async () => {
    sessionStorage.setItem(SKIP_KEY, '1')
    await render()
    expect(railStates()).toEqual(['Skipped', 'Skipped', 'Current'])
  })

  it('goes back from a skipped first pick to the connect step and clears the skip', async () => {
    sessionStorage.setItem(SKIP_KEY, '1')
    await render()
    await click(byText('Back'))
    expect(headingTitle()).toBe('Connect HashPack')
    expect(sessionStorage.getItem(SKIP_KEY)).toBeNull()
  })

  it('resumes at the same step after a reload', async () => {
    wallet.initial = SESSION
    await render()
    root.unmount()
    root = createRoot(host)
    await render()
    expect(headingTitle()).toBe('Get testnet HBAR')
  })
})
