// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { SkipLink } from './SkipLink'

describe('SkipLink', () => {
  it('jumps to the main landmark and is hidden until it takes focus', () => {
    const html = renderToStaticMarkup(<SkipLink />)
    expect(html).toContain('href="#main"')
    expect(html).toContain('Skip to content')
    expect(html).toContain('sr-only')
  })
})
