// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoundSummary } from '@/lib/rounds'

let answer: RoundSummary[] | Error = []
vi.mock('@/lib/rounds', () => ({
  getRecentRounds: async () => {
    if (answer instanceof Error) throw answer
    return answer
  },
}))

import { latestReplayHref } from './SiteFooter'

beforeEach(() => {
  answer = []
})

describe('latestReplayHref', () => {
  it('points at the newest round replay', async () => {
    answer = [{ id: 'r-9' } as RoundSummary, { id: 'r-8' } as RoundSummary]
    await expect(latestReplayHref()).resolves.toBe('/replay/r-9')
  })

  it('falls back to verify when there are no rounds', async () => {
    await expect(latestReplayHref()).resolves.toBe('/verify')
  })

  it('falls back to verify when the rounds call fails', async () => {
    answer = new Error('down')
    await expect(latestReplayHref()).resolves.toBe('/verify')
  })
})
