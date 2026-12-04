// @vitest-environment happy-dom
import { renderToString } from 'react-dom/server'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WalletState } from '../../lib/wallet'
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

vi.mock('../../lib/wallet', () => ({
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
const headings = () => [...host.querySelectorAll('h2')].map((h) => h.textContent)
const click = async (el: HTMLElement | undefined) => {
  await act(async () => el?.click())
  await flush()
}

async function render() {
  await act(async () => root.render(<OnboardFlow />))
  await flush()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  wallet.initial = { status: 'disconnected' }
  wallet.connectWallet.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  sessionStorage.clear()
})

describe('OnboardFlow', () => {
  it('renders the three steps and a skip link to the race home on a fresh visit', () => {
    const html = renderToString(<OnboardFlow />)
    expect(html).toContain('1. Get a testnet account and HBAR')
    expect(html).toContain('2. Connect HashPack')
    expect(html).toContain('3. Play')
    expect(html).toContain(FAUCET_URL)
    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>Skip<\/a>/)
  })

  it('shows only step 3 with the account ID when a wallet session exists', async () => {
    wallet.initial = { status: 'connected', accountId: '0.0.1234' }
    await render()
    expect(headings()).toEqual(['3. Play'])
    expect(host.textContent).toContain('Connected as 0.0.1234')
  })

  it('disables the connect button while connecting after Continue', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onState?.({ status: 'connecting' })
      return new Promise(() => {})
    })
    await render()
    await click(byText('Continue'))
    await click(byText('Connect HashPack'))
    const button = byText('Connecting…') as HTMLButtonElement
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

  it('goes straight to step 3 when the player skipped earlier in the session', async () => {
    sessionStorage.setItem(SKIP_KEY, '1')
    await render()
    expect(headings()).toEqual(['3. Play'])
  })
})
