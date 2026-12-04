import { describe, expect, it } from 'vitest'
import { cookieStage } from '../components/fortune/stage'
import { mockFortune } from './mock'

// Fixed clock: the mock deadlines are far from it, so the stages hold on any real date.
const NOW = Date.parse('2026-12-04T12:00:00Z')

function stageOf(id: string) {
  const f = mockFortune(id)
  if (!f) throw new Error(`no mock fortune ${id}`)
  return cookieStage(f.state, f.outcome?.hit ?? null, Date.parse(f.deadline), NOW)
}

describe('mock fortune stages', () => {
  it.each([
    ['f-1a2b3c4d', 'sealed'],
    ['f-5e6f7a8b', 'cracking'],
    ['f-2b3c4d5e', 'called_it'],
    ['f-3c4d5e6f', 'wrong'],
    ['f-4d5e6f70', 'void'],
  ])('%s maps to %s', (id, stage) => {
    expect(stageOf(id)).toBe(stage)
  })

  it('returns undefined for an unknown id', () => {
    expect(mockFortune('f-00000000')).toBeUndefined()
  })
})
