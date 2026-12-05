// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SEEN_KEY } from '@/lib/session'
import { ConnectView } from './ConnectView'

const wallet = vi.hoisted(() => ({
  session: null as { accountId: string } | null,
  connectWallet: vi.fn(),
  disconnectWallet: vi.fn(),
  onPairing: undefined as undefined | ((uri: string) => void),
}))
const router = vi.hoisted(() => ({ replace: vi.fn() }))

vi.mock('next/navigation', () => ({ useRouter: () => router }))
vi.mock('next/link', async () => {
  const { createElement } = await import('react')
  return {
    default: (props: { href: string; children?: unknown; [key: string]: unknown }) =>
      createElement('a', props as Record<string, unknown>, props.children as never),
  }
})
vi.mock('@/lib/wallet', () => ({
  connectWallet: wallet.connectWallet,
  disconnectWallet: wallet.disconnectWallet,
  getWalletSession: () => wallet.session,
  subscribeWallet: () => () => {},
  subscribePairing: (listener: (uri: string) => void) => {
    wallet.onPairing = listener
    return () => {}
  },
}))

let host: HTMLDivElement
let root: Root

const flush = () => act(async () => {})
const byText = (text: string) =>
  [...host.querySelectorAll('button, a')].find((el) => el.textContent === text) as HTMLElement | undefined
const click = async (el: HTMLElement | undefined) => {
  await act(async () => el?.click())
  await flush()
}
async function render(configured = true) {
  const view = <ConnectView configured={configured} />
  await act(async () => root.render(view))
  await flush()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  wallet.session = null
  wallet.connectWallet.mockReset()
  wallet.disconnectWallet.mockReset()
  router.replace.mockReset()
  localStorage.clear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  localStorage.clear()
})

describe('ConnectView', () => {
  it('shows the idle state with HashPack, spectator and new-player links', () => {
    const html = renderToStaticMarkup(<ConnectView configured />)
    expect(html).toContain('Connect HashPack')
    expect(html).toMatch(/<a [^>]*href="\/app"[^>]*>Continue as spectator<\/a>/)
    expect(html).toMatch(/<a [^>]*href="\/onboarding"[^>]*>New player\? Set up your wallet<\/a>/)
  })

  it('explains what the wallet signs and never does', () => {
    const html = renderToStaticMarkup(<ConnectView configured />)
    expect(html).toContain('0.5 HBAR entry')
    expect(html).toContain('never holds your keys')
  })

  it('shows the not-configured state with no connect button when the project id is empty', async () => {
    await render(false)
    expect(host.textContent).toContain('Wallet connect is not configured on this deployment')
    expect(byText('Connect HashPack')).toBeUndefined()
    expect(byText('Continue as spectator')?.getAttribute('href')).toBe('/app')
  })

  it('disables the connect action and shows the pairing link while connecting', async () => {
    const uri = 'wc:abc@2?relay-protocol=irn&symKey=k'
    wallet.connectWallet.mockImplementation(() => {
      wallet.onPairing?.(uri)
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.textContent).toContain('Waiting for HashPack')
    expect((byText('Connecting') as HTMLButtonElement).disabled).toBe(true)
    expect(byText('Open pairing link')?.getAttribute('href')).toBe(uri)
  })

  it('ignores a pairing value that is not a wc: URI', async () => {
    wallet.connectWallet.mockImplementation(() => {
      wallet.onPairing?.('javascript:alert(1)')
      return new Promise(() => {})
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(byText('Open pairing link')).toBeUndefined()
    expect(host.querySelector('code')).toBeNull()
  })

  it('shows a plain cancelled message with retry when the pairing is rejected', async () => {
    wallet.connectWallet.mockRejectedValue({ code: 'cancelled' })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('[role="alert"]')?.textContent).toBe(
      'The pairing was cancelled in HashPack. Nothing was connected.',
    )
    expect(byText('Try again')).toBeDefined()
    expect(router.replace).not.toHaveBeenCalled()
  })

  it('does not show the old pairing link on a new attempt after one timed out', async () => {
    const uri = 'wc:old@2?relay-protocol=irn&symKey=k'
    wallet.connectWallet.mockImplementationOnce(async () => {
      wallet.onPairing?.(uri)
      throw { code: 'unreachable' }
    })
    await render()
    await click(byText('Connect HashPack'))
    expect(byText('Open pairing link')).toBeUndefined()

    wallet.connectWallet.mockImplementation(() => new Promise(() => {}))
    await click(byText('Try again'))
    expect(host.textContent).toContain('Waiting for HashPack')
    expect(byText('Open pairing link')).toBeUndefined()
    expect(host.querySelector('code')).toBeNull()
  })

  it('offers no second connect action while an attempt is pending', async () => {
    wallet.connectWallet.mockImplementation(() => new Promise(() => {}))
    await render()
    await click(byText('Connect HashPack'))
    expect(byText('Connect HashPack')).toBeUndefined()
    const pending = byText('Connecting') as HTMLButtonElement
    expect(pending.disabled).toBe(true)
    await click(pending)
    expect(wallet.connectWallet).toHaveBeenCalledTimes(1)
  })

  it('shows the HashPack not found state when the wallet cannot be reached', async () => {
    wallet.connectWallet.mockRejectedValue({ code: 'unreachable' })
    await render()
    await click(byText('Connect HashPack'))
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("HashPack didn't answer")
    expect(byText('Try again')).toBeDefined()
  })

  it('sends a new wallet to onboarding after a successful connection', async () => {
    wallet.connectWallet.mockResolvedValue({ accountId: '0.0.7' })
    await render()
    await click(byText('Connect HashPack'))
    expect(router.replace).toHaveBeenCalledWith('/onboarding')
  })

  it('sends a returning wallet to the dashboard after a successful connection', async () => {
    localStorage.setItem(SEEN_KEY, JSON.stringify(['0.0.7']))
    wallet.connectWallet.mockResolvedValue({ accountId: '0.0.7' })
    await render()
    await click(byText('Connect HashPack'))
    expect(router.replace).toHaveBeenCalledWith('/app')
  })

  it('shows the connected account with Continue and Sign out when a wallet is already connected', async () => {
    wallet.session = { accountId: '0.0.7' }
    await render()
    expect(host.textContent).toContain('0.0.7')
    expect(byText('Connect HashPack')).toBeUndefined()
    await click(byText('Continue'))
    expect(router.replace).toHaveBeenCalledWith('/onboarding')
  })

  it('signs out through the wallet when Sign out is pressed', async () => {
    wallet.session = { accountId: '0.0.7' }
    wallet.disconnectWallet.mockResolvedValue(undefined)
    await render()
    await click(byText('Sign out'))
    expect(wallet.disconnectWallet).toHaveBeenCalledTimes(1)
  })
})
