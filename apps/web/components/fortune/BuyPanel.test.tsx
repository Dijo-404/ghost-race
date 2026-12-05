import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { BuyPanel } from './BuyPanel'

const base = { speed: false, onSpeed: () => {}, busy: false, step: null, error: null, onBuy: () => {} }

describe('BuyPanel', () => {
  it('offers the buy button and the speed toggle', () => {
    const html = renderToString(<BuyPanel {...base} />)
    expect(html).toContain('Buy a fortune')
    expect(html).toContain('Speed cookie (10 min, demo)')
    expect(html).toContain('type="checkbox"')
    expect(html).not.toContain('aria-busy')
  })

  it('shows the payment step while buying and disables the button', () => {
    const html = renderToString(<BuyPanel {...base} busy step="signing" />)
    expect(html).toContain('Sign the payment')
    expect(html).toContain('disabled=""')
    expect(html).toContain('aria-busy="true"')
    expect(html).not.toContain('Buy a fortune')
  })

  it('falls back to Buying when no step has arrived yet', () => {
    expect(renderToString(<BuyPanel {...base} busy step={null} />)).toContain('Buying')
  })

  it('shows the error as an alert and keeps the button enabled for a retry', () => {
    const html = renderToString(<BuyPanel {...base} error="Payment didn't settle, your entry wasn't taken. Try again." />)
    expect(html).toContain('role="alert"')
    expect(html).toContain('Try again.')
    expect(html).not.toContain('disabled=""')
  })
})
