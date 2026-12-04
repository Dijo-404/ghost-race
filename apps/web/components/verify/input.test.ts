import { describe, expect, it, vi } from 'vitest'
import type { VerifyRead } from '../../lib/mirror'
import { loadRound, roundParam } from './input'

const TOPICS = { commits: '0.0.1', rounds: '0.0.2', ledger: '0.0.3' }

describe('loadRound', () => {
  it('reads the round from Mirror with the ghost name and its topics', async () => {
    const read = { input: { id: 'r-2026-12-05T10:05Z', ghost: 'moth.example.eth', commits: [], reveal: null, quotes: [], result: null }, unparsed: [] } as unknown as VerifyRead
    const deps = {
      ghost: 'moth.example.eth',
      getGhostTopics: vi.fn(async () => TOPICS),
      fetchVerifyInput: vi.fn(async () => read),
    }
    const round = await loadRound('r-2026-12-05T10:05Z', deps as never)
    expect(deps.getGhostTopics).toHaveBeenCalledWith('moth.example.eth')
    expect(deps.fetchVerifyInput).toHaveBeenCalledWith({
      id: 'r-2026-12-05T10:05Z',
      ghost: 'moth.example.eth',
      topics: TOPICS,
    })
    expect(round.input.swap).toBeNull()
    expect(round.unparsed).toEqual([])
  })

  it('rejects a malformed ID before any read', async () => {
    const deps = { ghost: 'moth.example.eth', getGhostTopics: vi.fn(), fetchVerifyInput: vi.fn() }
    await expect(loadRound('x/../secret', deps as never)).rejects.toThrow('Not a round ID')
    expect(deps.getGhostTopics).not.toHaveBeenCalled()
    expect(deps.fetchVerifyInput).not.toHaveBeenCalled()
  })
})

describe('roundParam', () => {
  it('decodes the race ID that Next hands over percent-encoded', async () => {
    expect(roundParam('r-2026-12-05T10%3A05Z')).toBe('r-2026-12-05T10:05Z')
    const read = { input: { id: 'r-2026-12-05T10:05Z', ghost: 'moth.example.eth', commits: [], reveal: null, quotes: [], result: null }, unparsed: [] } as unknown as VerifyRead
    const deps = { ghost: 'moth.example.eth', getGhostTopics: vi.fn(async () => TOPICS), fetchVerifyInput: vi.fn(async () => read) }
    await expect(loadRound(roundParam('r-2026-12-05T10%3A05Z'), deps as never)).resolves.toMatchObject({ unparsed: [] })
  })

  it('keeps a malformed encoding unchanged so loadRound rejects it', async () => {
    expect(roundParam('r-%E0%A4%A')).toBe('r-%E0%A4%A')
    const deps = { ghost: 'moth.example.eth', getGhostTopics: vi.fn(), fetchVerifyInput: vi.fn() }
    await expect(loadRound(roundParam('r-%E0%A4%A'), deps as never)).rejects.toThrow('Not a round ID')
  })
})
