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

import VerifyRoute from './page'

type Raw = { consensus_timestamp: string; message: string; sequence_number: number; topic_id: string }
const fixture = valid as unknown as { commits: { messages: Raw[] }; rounds: { messages: Raw[] } }
const ENCODED = 'r-2026-12-05T10%3A05Z'
const DECODED = 'r-2026-12-05T10:05Z'

// The Mirror Node answers topic reads with a page of messages; this stubs only that HTTP boundary.
function stubMirror(commits: Raw[] = fixture.commits.messages, rounds: Raw[] = fixture.rounds.messages) {
  const fetchMock = vi.fn(async (input: string | URL | Request) => {
    const url = String(input)
    const topic = /\/topics\/([\d.]+)\/messages/.exec(url)?.[1]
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
  act(() => root.render(<VerifyRoute />))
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
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, media: '', addEventListener() {}, removeEventListener() {} }) as unknown as MediaQueryList),
  )
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

describe('/verify/[id] page', () => {
  it('decodes the round ID before the Mirror reader matches it', async () => {
    const fetchMock = stubMirror()
    render()
    await waitFor(() => host.querySelector('section') !== null)
    const urls = fetchMock.mock.calls.map(([input]) => String(input))
    expect(urls.some((u) => u.includes(`/topics/${TOPICS.commits}/messages`))).toBe(true)
    expect(host.querySelector('h1')?.textContent).toBe('Verify')
    expect(host.textContent).toContain(DECODED)
    expect(host.textContent).not.toContain('%3A')
    expect(host.querySelector('section')?.textContent).toContain('Verified: all checks pass')
  })

  it('shows the waiting text while the Mirror Node is read', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})))
    render()
    await act(() => new Promise<void>((done) => setTimeout(done, 5)))
    expect(host.textContent).toContain('Waiting for Mirror Node.')
  })

  it('shows the Mirror error when the topic is not found', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 404 })))
    render()
    await waitFor(() => host.textContent?.includes('not found') === true)
    expect(host.textContent).toContain(`topic ${TOPICS.commits} not found`)
    expect(host.querySelector('section')).toBeNull()
  })
})
