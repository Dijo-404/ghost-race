import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'

// Same "@/" alias as tsconfig paths, so tests resolve the modules the app imports.
export default defineConfig({
  resolve: {
    alias: { '@': fileURLToPath(new URL('.', import.meta.url)) },
  },
})
