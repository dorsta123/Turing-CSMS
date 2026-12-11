import { fileURLToPath } from 'node:url'

import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts'],
    environment: 'node',
    passWithNoTests: true,
  },
  resolve: {
    alias: {
      // The built server loads @turing/shared from its dist. Tests read the
      // source instead, so a change is visible without a rebuild — Vite
      // transpiles it either way, so it is the same code.
      '@turing/shared': fileURLToPath(new URL('./packages/shared/src/index.ts', import.meta.url)),
    },
  },
})
