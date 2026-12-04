import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const NOT_SCRIPTS = new Set(['run.ts', 'env.ts'])

export type Script = (argv: string[]) => unknown

export function listScripts(dir: string): string[] {
  return readdirSync(dir)
    .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !NOT_SCRIPTS.has(file))
    .map((file) => file.slice(0, -'.ts'.length))
    .sort()
}

export async function dispatch(argv: string[], dir: string = here): Promise<number> {
  const scripts = listScripts(dir)
  const [name, ...args] = argv
  if (name === undefined || !scripts.includes(name)) {
    const reason = name === undefined ? 'No script given.' : `Unknown script "${name}".`
    const list = scripts.length > 0 ? scripts.map((s) => `  ${s}`).join('\n') : '  (none yet, see scripts/README.md)'
    console.error(`${reason}\nAvailable scripts:\n${list}\nUsage: npm run run -w @ghost/scripts -- <name> [args]`)
    return 1
  }
  const mod = (await import(pathToFileURL(join(dir, `${name}.ts`)).href)) as { default?: unknown }
  if (typeof mod.default !== 'function') {
    console.error(`Script "${name}" must default-export an async function that receives argv.`)
    return 1
  }
  await (mod.default as Script)(args)
  return 0
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  dispatch(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error: unknown) => {
      console.error(error)
      process.exitCode = 1
    },
  )
}
