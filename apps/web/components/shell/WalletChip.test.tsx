// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const wallet = vi.hoisted(() => ({
  session: null as { accountId: string } | null,
  disconnectWallet: vi.fn(async () => {}),
}))

vi.mock('@/lib/wallet', () => ({
  getWalletSession: () => wallet.session,
  subscribeWallet: () => () => {},
  disconnectWallet: wallet.disconnectWallet,
}))

import { WalletChip } from './WalletChip'

let host: HTMLDivElement
let root: Root

const flush = () => act(async () => {})
const toggle = () => host.querySelector('button[aria-controls="account-menu"]') as HTMLButtonElement
const signOut = () => [...host.querySelectorAll('button')].find((b) => b.textContent === 'Sign out') as HTMLButtonElement | undefined

async function render() {
  await act(async () => root.render(<WalletChip />))
  await flush()
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  wallet.session = { accountId: '0.0.42' }
  wallet.disconnectWallet.mockClear()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

describe('WalletChip when connected', () => {
  it('shows the account as a closed menu button with a 44 px touch target', async () => {
    await render()
    expect(toggle().textContent).toContain('0.0.42')
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(toggle().className).toContain('min-h-11')
    expect(signOut()).toBeUndefined()
  })

  it('opens a menu with Sign out and closes it on Escape', async () => {
    await render()
    await act(async () => toggle().click())
    expect(toggle().getAttribute('aria-expanded')).toBe('true')
    expect(signOut()).toBeDefined()

    await act(async () => {
      toggle().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(signOut()).toBeUndefined()
  })

  it('stays open when focus is lost with no new target, as Safari and Firefox do on a mouse click', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => {
      toggle().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: null }))
    })
    expect(signOut()).toBeDefined()
  })

  it('closes when focus moves to an element outside the menu', async () => {
    await render()
    await act(async () => toggle().click())
    const outside = document.createElement('button')
    document.body.appendChild(outside)
    await act(async () => {
      toggle().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }))
    })
    outside.remove()
    expect(signOut()).toBeUndefined()
  })

  it('keeps focus inside the menu open', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => {
      toggle().dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: signOut() ?? null }))
    })
    expect(signOut()).toBeDefined()
  })

  it('closes on a pointer press outside, including one that never focused anything', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => {
      document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(signOut()).toBeUndefined()
  })

  it('stays open on a pointer press on the menu itself', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => {
      signOut()?.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    })
    expect(signOut()).toBeDefined()
  })

  it('returns focus to the toggle after Escape from inside the menu', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => signOut()?.focus())
    await act(async () => {
      signOut()?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(signOut()).toBeUndefined()
    expect(document.activeElement).toBe(toggle())
  })

  it('closes the menu when the account changes', async () => {
    await render()
    await act(async () => toggle().click())
    wallet.session = { accountId: '0.0.99' }
    await render()
    expect(toggle().getAttribute('aria-expanded')).toBe('false')
    expect(signOut()).toBeUndefined()
  })

  it('moves focus to Sign in after signing out, since the toggle goes away', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => signOut()?.click())
    wallet.session = null
    await render()
    expect(document.activeElement).toBe(host.querySelector('a[href="/connect"]'))
  })

  it('signs out through the wallet and closes the menu', async () => {
    await render()
    await act(async () => toggle().click())
    await act(async () => signOut()?.click())

    expect(wallet.disconnectWallet).toHaveBeenCalledTimes(1)
    expect(signOut()).toBeUndefined()
  })
})

describe('WalletChip when signed out', () => {
  it('offers Sign in and no menu', async () => {
    wallet.session = null
    await render()
    expect(host.querySelector('a[href="/connect"]')?.textContent).toBe('Sign in')
    expect(toggle()).toBeNull()
  })
})
