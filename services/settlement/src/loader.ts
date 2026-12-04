import { readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

export type Loaded<T> = { file: string; value: T }

export function isModuleFile(file: string): boolean {
  return /\.(ts|js)$/.test(file) && !file.endsWith('.d.ts') && !/\.test\.(ts|js)$/.test(file)
}

export async function loadModules<T>(dir: string): Promise<Loaded<T>[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const files = entries
    .filter((entry) => entry.isFile() && isModuleFile(entry.name))
    .map((entry) => entry.name)
    .sort()

  const loaded: Loaded<T>[] = []
  for (const file of files) {
    const mod = (await import(pathToFileURL(join(dir, file)).href)) as { default?: T }
    if (mod.default === undefined) throw new Error(`${file} has no default export`)
    loaded.push({ file, value: mod.default })
  }
  return loaded
}
