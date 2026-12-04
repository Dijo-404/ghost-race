import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { dispatch, listScripts } from './run.js'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'ghost-run-'))
})

afterEach(() => {
  vi.restoreAllMocks()
  rmSync(dir, { recursive: true, force: true })
})

function write(file: string, body: string): void {
  writeFileSync(join(dir, file), body)
}

describe('listScripts', () => {
  it('lists only script modules, sorted', () => {
    write('b.ts', 'export default async () => {}')
    write('a.ts', 'export default async () => {}')
    write('run.ts', '')
    write('env.ts', '')
    write('a.test.ts', '')
    write('notes.md', '')
    expect(listScripts(dir)).toEqual(['a', 'b'])
  })
})

describe('dispatch', () => {
  it('lists the available scripts and fails for an unknown name', async () => {
    write('seed.ts', 'export default async () => {}')
    const error = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await dispatch(['nope'], dir)).toBe(1)
    const message = error.mock.calls.map((call) => String(call[0])).join('\n')
    expect(message).toContain('Unknown script "nope"')
    expect(message).toContain('  seed')
  })

  it('fails when no name is given', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await dispatch([], dir)).toBe(1)
  })

  it('calls the named script with the remaining arguments', async () => {
    write('hello.ts', 'export default async (argv: string[]) => { (globalThis as { ghostArgs?: string[] }).ghostArgs = argv }')
    expect(await dispatch(['hello', '--x', '1'], dir)).toBe(0)
    expect((globalThis as { ghostArgs?: string[] }).ghostArgs).toEqual(['--x', '1'])
  })

  it('fails when the script has no default export function', async () => {
    write('bad.ts', 'export const value = 1')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await dispatch(['bad'], dir)).toBe(1)
  })
})
