import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadEnvFile, need, opt } from './env.js'

const NAME = 'GHOST_SCRIPTS_TEST_VAR'
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ghost-env-'))
  delete process.env[NAME]
})

afterEach(() => {
  delete process.env[NAME]
  rmSync(dir, { recursive: true, force: true })
})

describe('need', () => {
  it('returns the value when set', () => {
    process.env[NAME] = 'abc'
    expect(need(NAME)).toBe('abc')
  })

  it('throws naming the variable when unset or empty', () => {
    expect(() => need(NAME)).toThrow(NAME)
    process.env[NAME] = ''
    expect(() => need(NAME)).toThrow(NAME)
  })
})

describe('opt', () => {
  it('returns the fallback when unset or empty, the value otherwise', () => {
    expect(opt(NAME, 'fallback')).toBe('fallback')
    process.env[NAME] = ''
    expect(opt(NAME, 'fallback')).toBe('fallback')
    process.env[NAME] = 'set'
    expect(opt(NAME, 'fallback')).toBe('set')
  })
})

describe('loadEnvFile', () => {
  it('returns false for a missing file', () => {
    expect(loadEnvFile(join(dir, 'missing.env'))).toBe(false)
  })

  it('loads variables without overriding existing ones', () => {
    const file = join(dir, '.env')
    writeFileSync(file, `${NAME}=from-file\n`)
    expect(loadEnvFile(file)).toBe(true)
    expect(process.env[NAME]).toBe('from-file')

    writeFileSync(file, `${NAME}=other\n`)
    process.env[NAME] = 'kept'
    loadEnvFile(file)
    expect(process.env[NAME]).toBe('kept')
  })
})
