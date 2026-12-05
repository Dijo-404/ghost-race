import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Same "@/" alias as tsconfig paths, so tests resolve the modules the app imports.
// Next's tsconfig sets jsx "preserve" for the build; vitest must transform JSX itself, and
// folder tsconfigs (which override jsx) are not found for every page, so set it here.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
  oxc: {
    jsx: { runtime: 'automatic' },
  },
})
