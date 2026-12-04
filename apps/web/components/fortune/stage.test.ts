import { describe, expect, it } from 'vitest'
import { cookieStage, pollDelay } from './stage'

const DEADLINE = Date.parse('2026-12-06T10:07:31Z')
const BEFORE = DEADLINE - 1
const AT = DEADLINE
const AFTER = DEADLINE + 5_000

describe('cookieStage', () => {
  it('keeps a sealed cookie sealed before the deadline', () => {
    expect(cookieStage('sealed', null, DEADLINE, BEFORE)).toBe('sealed')
  })

  it('cracks a sealed cookie at exactly the deadline', () => {
    expect(cookieStage('sealed', null, DEADLINE, AT)).toBe('cracking')
  })

  it('cracks a sealed cookie after the deadline', () => {
    expect(cookieStage('sealed', null, DEADLINE, AFTER)).toBe('cracking')
  })

  it('shows called it for a revealed hit', () => {
    expect(cookieStage('revealed', true, DEADLINE, AFTER)).toBe('called_it')
  })

  it('shows wrong for a revealed miss', () => {
    expect(cookieStage('revealed', false, DEADLINE, AFTER)).toBe('wrong')
  })

  it('keeps cracking while a revealed cookie has no outcome yet', () => {
    expect(cookieStage('revealed', null, DEADLINE, AFTER)).toBe('cracking')
  })

  it('shows void for a void fortune at any time', () => {
    expect(cookieStage('void', null, DEADLINE, BEFORE)).toBe('void')
    expect(cookieStage('void', null, DEADLINE, AFTER)).toBe('void')
  })
})

describe('pollDelay', () => {
  const fortune = { state: 'sealed' as const, outcome: null, deadline: '2026-12-06T10:07:31Z' }
  const end = Date.parse(fortune.deadline)

  it('polls every 10 seconds while the cookie is sealed far from the deadline', () => {
    expect(pollDelay(fortune, end - 5 * 60_000)).toBe(10_000)
  })

  it('polls every 2 seconds in the last minute', () => {
    expect(pollDelay(fortune, end - 60_000)).toBe(2_000)
  })

  it('polls every 2 seconds while cracking', () => {
    expect(pollDelay(fortune, end)).toBe(2_000)
  })

  it('stops once the outcome is known', () => {
    expect(pollDelay({ ...fortune, state: 'revealed', outcome: { hit: true } }, end + 1)).toBeNull()
    expect(pollDelay({ ...fortune, state: 'void' }, end + 1)).toBeNull()
  })
})
