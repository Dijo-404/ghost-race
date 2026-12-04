import { renderToString } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FAUCET_URL } from './steps'
import { OnboardFlow } from './OnboardFlow'

describe('OnboardFlow', () => {
  it('renders the three steps and a skip link to the race home on a fresh visit', () => {
    const html = renderToString(<OnboardFlow />)
    expect(html).toContain('1. Get a testnet account and HBAR')
    expect(html).toContain('2. Connect HashPack')
    expect(html).toContain('3. Play')
    expect(html).toContain(FAUCET_URL)
    expect(html).toMatch(/<a [^>]*href="\/"[^>]*>Skip<\/a>/)
  })
})
