// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { CurrentRound } from '@/lib/api.types'

const getCurrentRound = vi.fn<() => Promise<CurrentRound>>()
let pathname = '/app'

vi.mock('next/navigation', () => ({ usePathname: () => pathname }))
vi.mock('@/lib/api', () => ({ getCurrentRound: () => getCurrentRound() }))
vi.mock('@/lib/wallet', () => ({
  getWalletSession: () => null,
  subscribeWallet: () => () => {},
}))

import { AppShell } from './AppShell'
import { RoundStatusPill } from './RoundStatusPill'
import { SiteFooter } from './SiteFooter'
import { SiteNav } from './SiteNav'
import { WalletChip } from './WalletChip'

const round: CurrentRound = {
  id: 'r-9',
  state: 'entry',
  opensAt: '2026-12-05T10:00:00Z',
  entryClosesAt: '2026-12-05T10:04:00Z',
  closesAt: '2026-12-05T10:05:00Z',
  entryFeeTinybar: '50000000',
  commit: null,
  openQuote: null,
  serverTime: new Date().toISOString(),
}

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  getCurrentRound.mockReset()
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

async function flush() {
  await act(async () => {
    await Promise.resolve()
  })
}

describe('SiteNav', () => {
  it('lists the five marketing links and a Sign in link beside Launch app', () => {
    const html = renderToStaticMarkup(<SiteNav />)
    for (const label of ['How it works', 'Ghost', 'Ledger', 'Verify', 'Docs']) expect(html).toContain(label)
    expect(html).toContain('href="/#how"')
    expect(html).toContain('href="/connect"')
    expect(html).toContain('href="/app"')
    expect(html).toContain('aria-expanded="false"')
  })

  it('opens the mobile panel from the hamburger button', () => {
    act(() => root.render(<SiteNav />))
    const toggle = host.querySelector('button[aria-controls="site-menu"]') as HTMLButtonElement
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    act(() => toggle.click())
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(host.querySelector('#site-menu')).not.toBeNull()
  })
})

describe('SiteFooter', () => {
  it('has the five columns and a testnet notice', () => {
    const html = renderToStaticMarkup(<SiteFooter />)
    for (const name of ['Product', 'Proof', 'Build', 'Network', 'Notice']) expect(html).toContain(`aria-label="${name}"`)
    expect(html).toContain('Testnet only')
  })
})

describe('AppShell', () => {
  it('marks the active destination and never lists the dev pages', () => {
    pathname = '/live'
    act(() => root.render(<AppShell><p>page</p></AppShell>))
    const current = host.querySelectorAll('[aria-current="page"]')
    expect(current.length).toBeGreaterThan(0)
    expect(current[0]?.getAttribute('href')).toBe('/live')
    expect(host.innerHTML).not.toContain('/dev')
    expect(host.textContent).toContain('page')
  })

  it('shows Overview as active only on the dashboard path', () => {
    pathname = '/app'
    act(() => root.render(<AppShell><p>x</p></AppShell>))
    expect(host.querySelector('a[aria-current="page"][href="/app"]')).not.toBeNull()
    expect(host.querySelector('a[href="/live"][aria-current]')).toBeNull()
  })
})

describe('WalletChip', () => {
  it('offers Sign in when no wallet is connected', () => {
    const html = renderToStaticMarkup(<WalletChip />)
    expect(html).toContain('href="/connect"')
    expect(html).toContain('Sign in')
  })
})

describe('RoundStatusPill', () => {
  it('shows the round state and countdown once the API answers', async () => {
    getCurrentRound.mockResolvedValue(round)
    act(() => root.render(<RoundStatusPill />))
    await flush()
    expect(host.textContent).toContain('Entry open')
  })

  it('shows API unreachable in the warn tone when the call fails', async () => {
    getCurrentRound.mockRejectedValue(new Error('down'))
    act(() => root.render(<RoundStatusPill />))
    await flush()
    expect(host.textContent).toContain('API unreachable')
    expect(host.querySelector('.text-warn')).not.toBeNull()
  })
})
