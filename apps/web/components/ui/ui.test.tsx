// @vitest-environment happy-dom
import { act } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { Badge, StatusPill } from './Badge'
import { Button } from './Button'
import { Card } from './Card'
import { ChartWindow } from './ChartWindow'
import { Container } from './Container'
import { EmptyState } from './EmptyState'
import { KeyValuePanel } from './KeyValuePanel'
import { PageHeader } from './PageHeader'
import { Section } from './Section'
import { Skeleton } from './Skeleton'
import { Stat } from './Stat'
import { Table } from './Table'
import { UtcClock } from './UtcClock'

describe('Button', () => {
  it('renders a real button with the primary variant by default', () => {
    const html = renderToStaticMarkup(<Button>Pick UP</Button>)
    expect(html).toContain('<button')
    expect(html).toContain('type="button"')
    expect(html).toContain('bg-primary')
    expect(html).toContain('rounded-lg')
  })

  it('renders a link when given href, with its accessible name', () => {
    const html = renderToStaticMarkup(<Button href="/app">Launch app</Button>)
    expect(html).toContain('<a ')
    expect(html).toContain('href="/app"')
    expect(html).toContain('Launch app')
  })

  it('uses the near-white pill for the inverse variant', () => {
    const html = renderToStaticMarkup(<Button variant="inverse" href="/app">Launch app</Button>)
    expect(html).toContain('bg-inverse')
    expect(html).toContain('rounded-full')
  })

  it('lets shape override the variant default', () => {
    const html = renderToStaticMarkup(<Button variant="secondary" shape="pill">Sign in</Button>)
    expect(html).toContain('rounded-full')
    expect(html).not.toContain('rounded-lg')
  })

  it('is disabled and marked busy while loading', () => {
    const html = renderToStaticMarkup(<Button loading>Pay</Button>)
    expect(html).toContain('disabled=""')
    expect(html).toContain('aria-busy="true"')
    expect(html).toContain('animate-spin')
  })

  it('keeps the button disabled when disabled is set', () => {
    const html = renderToStaticMarkup(<Button disabled>Pick DOWN</Button>)
    expect(html).toContain('disabled=""')
  })

  it('keeps a 44 px touch height on phones at both sizes', () => {
    expect(renderToStaticMarkup(<Button>a</Button>)).toContain('min-h-11')
    expect(renderToStaticMarkup(<Button size="lg">a</Button>)).toContain('min-h-11')
  })
})

describe('Badge and StatusPill', () => {
  it('applies the tone and an optional dot marked as decorative', () => {
    const html = renderToStaticMarkup(<Badge tone="success" dot>verified</Badge>)
    expect(html).toContain('text-win')
    expect(html).toContain('aria-hidden="true"')
    expect(html).toContain('verified')
  })

  it('drops the dot unless asked, and pulses only when asked', () => {
    expect(renderToStaticMarkup(<Badge>plain</Badge>)).not.toContain('aria-hidden')
    const pulsing = renderToStaticMarkup(<StatusPill tone="accent" pulse>Entry open</StatusPill>)
    expect(pulsing).toContain('animate-pulse')
    expect(pulsing).toContain('motion-reduce:animate-none')
    expect(renderToStaticMarkup(<StatusPill tone="warn">API unreachable</StatusPill>)).not.toContain('animate-pulse')
  })

  it('renders the danger tone in the fail colour', () => {
    expect(renderToStaticMarkup(<StatusPill tone="danger">Void</StatusPill>)).toContain('text-fail')
  })
})

describe('Section, PageHeader, Container, Card', () => {
  it('mutes the title except the highlighted phrase', () => {
    const html = renderToStaticMarkup(
      <Section id="how" eyebrow="How it works" title="Seal the move, then race it" highlight="race it" />,
    )
    expect(html).toContain('id="how"')
    expect(html).toContain('text-muted')
    expect(html).toContain('<span class="text-paper">race it</span>')
    expect(html).toContain('How it works')
  })

  it('renders a section title without a highlight as plain muted text', () => {
    const html = renderToStaticMarkup(<Section title="Ledger" />)
    expect(html).toContain('Ledger')
    expect(html).not.toContain('text-paper')
  })

  it('renders the page heading as an h1 with actions', () => {
    const html = renderToStaticMarkup(<PageHeader title="My picks" eyebrow="Account" actions={<Button>Refresh</Button>} />)
    expect(html).toContain('<h1')
    expect(html).toContain('My picks')
    expect(html).toContain('Refresh')
  })

  it('centers content in a 1280 px container with the responsive padding', () => {
    const html = renderToStaticMarkup(<Container>x</Container>)
    expect(html).toContain('max-w-[1280px]')
    expect(html).toContain('px-6')
    expect(html).toContain('md:px-8')
  })

  it('defaults cards to the flat variant', () => {
    expect(renderToStaticMarkup(<Card>x</Card>)).toContain('bg-surface-1')
    expect(renderToStaticMarkup(<Card variant="featured">x</Card>)).toContain('border-edge-strong')
  })
})

describe('Stat', () => {
  it('shows the value with its sample size', () => {
    const html = renderToStaticMarkup(<Stat label="Brier" value="0.21" sampleSize={48} />)
    expect(html).toContain('0.21')
    expect(html).toContain('n = 48')
  })

  it('never invents a number when there is no data', () => {
    const html = renderToStaticMarkup(<Stat label="Rounds sealed" value={null} sampleSize={null} />)
    expect(html).toContain('No data yet')
    expect(html).toContain('n = 0')
    expect(html).not.toMatch(/>0</)
  })

  it('omits the sample line when no sample size is given', () => {
    expect(renderToStaticMarkup(<Stat label="Refunds" value={3} />)).not.toContain('n =')
  })
})

describe('KeyValuePanel', () => {
  it('lists label and value rows with a status token slot and corner marks', () => {
    const html = renderToStaticMarkup(
      <KeyValuePanel
        title="System"
        rows={[{ label: 'Round', value: 'r-42' }, { label: 'Commit', value: '#118' }]}
        status={<span>OPERATIONAL</span>}
      />,
    )
    expect(html).toContain('<dt')
    expect(html).toContain('Round')
    expect(html).toContain('r-42')
    expect(html).toContain('OPERATIONAL')
    expect(html.match(/aria-hidden="true"/g)?.length).toBe(4)
  })
})

describe('ChartWindow, Table, EmptyState, Skeleton', () => {
  it('frames a chart with a title, tags and a text summary', () => {
    const html = renderToStaticMarkup(
      <ChartWindow title="price.window" tags={[{ label: 'Ghost', color: 'ghost' }, { label: 'Player', color: 'player' }]} summary="Ghost ends 12 bps up.">
        <div>chart</div>
      </ChartWindow>,
    )
    expect(html).toContain('<figure')
    expect(html).toContain('price.window')
    expect(html).toContain('Player')
    expect(html).toContain('sr-only">Ghost ends 12 bps up.')
  })

  it('wraps the table so a wide one scrolls inside its own box', () => {
    const html = renderToStaticMarkup(
      <Table caption="Recent rounds">
        <thead><tr><th>Round</th></tr></thead>
        <tbody><tr><td>r-1</td></tr></tbody>
      </Table>,
    )
    expect(html).toContain('overflow-x-auto')
    expect(html).toContain('<caption class="sr-only">Recent rounds</caption>')
  })

  it('shows an empty state with its action', () => {
    const html = renderToStaticMarkup(<EmptyState title="No scored rounds yet" action={<Button href="/app">Go to the dashboard</Button>} />)
    expect(html).toContain('No scored rounds yet')
    expect(html).toContain('href="/app"')
  })

  it('announces the skeleton as loading', () => {
    expect(renderToStaticMarkup(<Skeleton />)).toContain('aria-label="Loading"')
  })
})

describe('UtcClock', () => {
  let host: HTMLDivElement
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-05T10:20:30Z'))
    host = document.createElement('div')
    document.body.appendChild(host)
  })
  afterEach(() => {
    vi.useRealTimers()
    host.remove()
  })

  it('renders a placeholder on the server and ticks each second on the client', () => {
    expect(renderToStaticMarkup(<UtcClock />)).toContain('--:--:-- UTC')
    const root = createRoot(host)
    act(() => root.render(<UtcClock />))
    act(() => vi.advanceTimersByTime(0))
    expect(host.textContent).toBe('10:20:30 UTC')
    act(() => vi.advanceTimersByTime(1000))
    expect(host.textContent).toBe('10:20:31 UTC')
    act(() => root.unmount())
  })
})
