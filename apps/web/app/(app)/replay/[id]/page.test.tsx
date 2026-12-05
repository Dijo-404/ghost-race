// @vitest-environment happy-dom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import valid from '@ghost/protocol/fixtures/valid.json'
import { clearMirrorCache } from '@/lib/mirror'

const route = vi.hoisted(() => ({ id: '' }))
const TOPICS = vi.hoisted(() => ({ commits: '0.0.1001', rounds: '0.0.1002', ledger: '0.0.1003' }))

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_ENS_NAME = 'moth.example.eth'
})

vi.mock('next/navigation', () => ({ useParams: () => route }))
vi.mock('@/lib/ens', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/ens')>()),
  getGhostTopics: vi.fn(async () => TOPICS),
}))

import ReplayRoute from './page'

type Raw = { consensus_timestamp: string; message: string; sequence_number: number; topic_id: string }
const fixture = valid as unknown as { commits: { messages: Raw[] }; rounds: { messages: Raw[] } }
const ENCODED = 'r-2026-12-05T10%3A05Z'
const DECODED = 'r-2026-12-05T10:05Z'
const RESULT_SEQUENCE = 4

// Stubs only the Mirror Node HTTP boundary; the real reader parses and matches the messages.
function stubMirror(commits: Raw[] = fixture.commits.messages, rounds: Raw[] = fixture.rounds.messages) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const topic = /\/topics\/([\d.]+)\/messages/.exec(String(input))?.[1]
    const list = topic === TOPICS.commits ? commits : topic === TOPICS.rounds ? rounds : null
    if (!list) return new Response('{}', { status: 404 })
    return Response.json({ messages: list.map((m) => ({ ...m, topic_id: topic })), links: { next: null } })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

let host: HTMLDivElement
let root: Root

function render() {
  act(() => root.render(<ReplayRoute />))
}

async function waitFor(check: () => boolean) {
  for (let i = 0; i < 300 && !check(); i++) {
    await act(() => new Promise<void>((done) => setTimeout(done, 10)))
  }
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  clearMirrorCache()
  route.id = ENCODED
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('/replay/[id] page', () => {
  it('decodes the round ID before the Mirror reader matches its messages', async () => {
    const fetchMock = stubMirror()
    render()
    await waitFor(() => host.textContent?.includes('Round replay') === true)
    expect(host.textContent).toContain('Round replay')
    expect(host.textContent).toContain(DECODED)
    expect(host.textContent).not.toContain('%3A')
    expect(host.textContent).not.toContain('no result on HCS')
    expect(fetchMock.mock.calls.some(([u]) => String(u).includes(`/topics/${TOPICS.rounds}/messages`))).toBe(true)
  })

  it('shows the Mirror Node loading text until the round is read', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    render()
    await act(() => new Promise<void>((done) => setTimeout(done, 5)))
    expect(host.textContent).toContain('Loading the round from the Mirror Node')
    expect(host.querySelector('h1')?.textContent).toBe('Round replay')
  })

  it('says the round has no result yet when no result message is on HCS', async () => {
    stubMirror(fixture.commits.messages, fixture.rounds.messages.filter((m) => m.sequence_number !== RESULT_SEQUENCE))
    render()
    await waitFor(() => host.textContent?.includes('no result on HCS') === true)
    expect(host.textContent).toContain('This round has no result on HCS yet.')
    expect(host.textContent).toContain('Round replay')
  })

  it('tells the reader what a valid round ID looks like when the ID is not one', async () => {
    route.id = 'abc'
    stubMirror()
    render()
    await waitFor(() => host.querySelector('[role="alert"]') !== null)
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Not a round ID: abc')
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Use a round ID such as r-2026-12-05T10:40Z.')
    expect(host.querySelector('[role="alert"]')?.textContent).not.toContain('Try again')
  })

  it('shows the Mirror error when the topic is not found', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    render()
    await waitFor(() => host.querySelector('[role="alert"]') !== null)
    expect(host.querySelector('[role="alert"]')?.textContent).toMatch(/topic 0\.0\.100[12] not found/)
    expect(host.textContent).toContain('Round replay')
  })
})
