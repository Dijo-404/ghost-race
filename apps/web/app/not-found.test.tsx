// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import NotFound from './not-found'

describe('NotFound', () => {
  it('has an h1, the main landmark, and links to the home page and the app', () => {
    const html = renderToStaticMarkup(<NotFound />)
    expect(html).toContain('<h1')
    expect(html).toContain('id="main"')
    expect(html).toContain('href="/"')
    expect(html).toContain('href="/app"')
  })
})
