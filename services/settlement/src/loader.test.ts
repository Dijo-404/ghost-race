import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadModules } from './loader.js'

let dir: string

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'settlement-loader-'))
})

afterEach(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('loadModules', () => {
  it('returns nothing for a missing folder', async () => {
    expect(await loadModules(join(dir, 'missing'))).toEqual([])
  })

  it('returns nothing for an empty folder', async () => {
    expect(await loadModules(dir)).toEqual([])
  })

  it('loads default exports from .js and .ts files in name order', async () => {
    await writeFile(join(dir, 'b.ts'), 'export default { name: "b" }\n')
    await writeFile(join(dir, 'a.js'), 'export default { name: "a" }\n')

    const loaded = await loadModules<{ name: string }>(dir)

    expect(loaded.map((item) => item.file)).toEqual(['a.js', 'b.ts'])
    expect(loaded.map((item) => item.value.name)).toEqual(['a', 'b'])
  })

  it('ignores tests, declarations, non-module files and folders', async () => {
    await writeFile(join(dir, 'real.js'), 'export default { name: "real" }\n')
    await writeFile(join(dir, 'real.test.ts'), 'throw new Error("must not load")\n')
    await writeFile(join(dir, 'types.d.ts'), 'export {}\n')
    await writeFile(join(dir, 'README.md'), '# notes\n')
    await writeFile(join(dir, 'data.json'), '{}\n')
    await mkdir(join(dir, 'folder.ts'))

    const loaded = await loadModules<{ name: string }>(dir)

    expect(loaded.map((item) => item.file)).toEqual(['real.js'])
  })

  it('fails loudly when a module has no default export', async () => {
    await writeFile(join(dir, 'bad.js'), 'export const name = "bad"\n')
    await expect(loadModules(dir)).rejects.toThrow('bad.js has no default export')
  })
})
