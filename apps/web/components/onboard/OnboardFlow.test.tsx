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

const wallet = vi.hoisted(() => ({
  initial: { status: 'disconnected' } as WalletState,
  onState: undefined as undefined | ((s: WalletState) => void),
  onPairing: undefined as undefined | ((uri: string) => void),
  connectWallet: vi.fn(),
}))

const env = vi.hoisted(() => ({ walletConnectProjectId: 'test-project' }))
vi.mock('@/lib/env', () => ({ env }))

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
  [...host.querySelectorAll('button, a')].find((el) => el.textContent === text) as HTMLElement | undefined
const headingTitle = () => host.querySelector('section h2, h2:not(nav h2)')?.textContent
const railCurrent = () => host.querySelector('[aria-current="step"]')?.textContent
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

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  wallet.initial = { status: 'disconnected' }
  env.walletConnectProjectId = 'test-project'
  wallet.connectWallet.mockReset()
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
  it('renders the progress rail and the first step on a fresh visit', () => {
    const html = renderToString(<OnboardFlow />)
    expect(html).toContain('Get testnet HBAR')
    expect(html).toContain('Connect wallet')
    expect(html).toContain('First pick')
    expect(html).toContain(FAUCET_URL)
    expect(html).toMatch(/<a [^>]*href="\/app"[^>]*>Skip setup<\/a>/)
    expect(html).toMatch(/aria-current="step"[^>]*>.*Get testnet HBAR/)
  })

  it('marks done, current and next steps on the rail', async () => {
    await render()
    expect(railStates()).toEqual(['Current', 'Next', 'Next'])
    await click(byText('Continue'))
    expect(railStates()).toEqual(['Done', 'Current', 'Next'])
    expect(railCurrent()).toContain('Connect wallet')
  })

  it('progresses from faucet to connect to first pick when the wallet connects', async () => {
    await render()
    await click(byText('Continue'))
    expect(headingTitle()).toBe('Connect HashPack')
    await emit({ status: 'connected', accountId: '0.0.1234' })
    expect(headingTitle()).toBe('Make a first pick')
    expect(railStates()).toEqual(['Done', 'Done', 'Current'])
    expect(host.textContent).toContain('Connected as 0.0.1234')
  })

  it('starts at first pick when a wallet session already exists', async () => {
    wallet.initial = { status: 'connected', accountId: '0.0.1234' }
    await render()
    expect(headingTitle()).toBe('Make a first pick')
    expect(host.textContent).toContain('Connected as 0.0.1234')
  })

  it('disables the connect button while connecting', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onState?.({ status: 'connecting' })
      return new Promise(() => {})
    })
    await render()
    await click(byText('Continue'))
    await click(byText('Connect HashPack'))
    const button = byText('Connecting') as HTMLButtonElement
    expect(button.disabled).toBe(true)
    expect(host.querySelector('[role="alert"]')).toBeNull()
  })

  it('shows the exact failure text in an alert when connecting is rejected', async () => {
    wallet.connectWallet.mockRejectedValue(new Error('unreachable'))
    await render()
    await click(byText('Continue'))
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
    await click(byText('Continue'))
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
    await click(byText('Continue'))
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
    await click(byText('Continue'))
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
    await click(byText('Continue'))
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
    await click(byText('Continue'))
    await click(byText('Connect HashPack'))
    expect(byText('Open pairing link')).toBeUndefined()
  })

  it('ignores a pairing value that is not a wc: URI', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onPairing?.('javascript:alert(1)')
      return new Promise(() => {})
    })
    await render()
    await click(byText('Continue'))
    await click(byText('Connect HashPack'))
    expect(host.querySelector('code')).toBeNull()
    expect(byText('Open pairing link')).toBeUndefined()
  })

  it('links skip to the dashboard and records the skip for the session', async () => {
    await render()
    const skip = byText('Skip setup')
    expect(skip?.getAttribute('href')).toBe('/app')
    await click(skip)
    expect(sessionStorage.getItem(SKIP_KEY)).toBe('1')
  })

  it('records a connected wallet as seen when it skips setup', async () => {
    wallet.initial = { status: 'connected', accountId: '0.0.1234' }
    await render()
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
    await click(byText('Continue'))
    expect(byText('Connect HashPack')).toBeUndefined()
    expect(host.textContent).toContain('Wallet connect is not set up on this deployment')
    expect(byText('Skip setup')?.getAttribute('href')).toBe('/app')
    expect(wallet.connectWallet).not.toHaveBeenCalled()
  })

  it('goes back from connect to the faucet step', async () => {
    await render()
    await click(byText('Continue'))
    expect(headingTitle()).toBe('Connect HashPack')
    await click(byText('Back'))
    expect(headingTitle()).toBe('Get testnet HBAR')
    expect(railStates()).toEqual(['Current', 'Next', 'Next'])
  })

  it('resumes at the connect step after a reload', async () => {
    await render()
    await click(byText('Continue'))
    root.unmount()
    root = createRoot(host)
    await render()
    expect(headingTitle()).toBe('Connect HashPack')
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
})
