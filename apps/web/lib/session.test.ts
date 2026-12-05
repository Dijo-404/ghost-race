// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { SEEN_KEY, destinationAfterConnect, isReturning, markSeen } from './session'

function memoryStore(initial: Record<string, string> = {}) {
  const data = { ...initial }
  return {
    data,
    getItem: (key: string) => data[key] ?? null,
    setItem: (key: string, value: string) => {
      data[key] = value
    },
  }
}

describe('session', () => {
  it('treats a wallet with no record as new and sends it to onboarding', () => {
    expect(isReturning('0.0.1', memoryStore())).toBe(false)
    expect(destinationAfterConnect('0.0.1', memoryStore())).toBe('/onboarding')
  })

  it('sends a wallet marked seen to the dashboard and keeps other wallets new', () => {
    const store = memoryStore()
    markSeen('0.0.1', store)
    expect(destinationAfterConnect('0.0.1', store)).toBe('/app')
    expect(destinationAfterConnect('0.0.2', store)).toBe('/onboarding')
  })

  it('does not duplicate a wallet id when marked twice', () => {
    const store = memoryStore()
    markSeen('0.0.1', store)
    markSeen('0.0.1', store)
    expect(JSON.parse(store.data[SEEN_KEY] ?? '[]')).toEqual(['0.0.1'])
  })

  it('treats corrupt storage as no record instead of throwing', () => {
    expect(isReturning('0.0.1', memoryStore({ [SEEN_KEY]: '{not json' }))).toBe(false)
    expect(isReturning('0.0.1', memoryStore({ [SEEN_KEY]: '"0.0.1"' }))).toBe(false)
  })

  it('answers no record when there is no storage (server render)', () => {
    expect(isReturning('0.0.1', null)).toBe(false)
    expect(destinationAfterConnect('0.0.1', null)).toBe('/onboarding')
  })

  it('uses the browser localStorage by default', () => {
    localStorage.clear()
    expect(destinationAfterConnect('0.0.9')).toBe('/onboarding')
    markSeen('0.0.9')
    expect(localStorage.getItem(SEEN_KEY)).toBe('["0.0.9"]')
    expect(destinationAfterConnect('0.0.9')).toBe('/app')
    localStorage.clear()
  })
})
