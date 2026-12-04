import { describe, expect, it } from 'vitest'
import { buildFortuneRequest } from './request'

describe('buildFortuneRequest', () => {
  it('asks for the speed horizon', () => {
    expect(buildFortuneRequest(true)).toEqual({ horizon: 'speed' })
  })

  it('sends no body for the default horizon', () => {
    expect(buildFortuneRequest(false)).toBeUndefined()
  })
})
