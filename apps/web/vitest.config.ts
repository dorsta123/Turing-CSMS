import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

/**
 * The web suite: components rendered into jsdom.
 *
 * Deliberately not `apps/web/vite.config.ts` with a `test` block bolted on.
 * That file configures the dev server and Tailwind, neither of which a test
 * needs, and the proxy it declares would quietly become part of the test
 * environment's story about where /api lives.
 */
export default defineConfig({
  plugins: [react()],
  test: {
    name: 'web',
    include: ['tests/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['./tests/setup.ts'],
    globals: false,
    restoreMocks: true,
  },
  resolve: {
    alias: {
      '@turing/shared': fileURLToPath(
        new URL('../../packages/shared/src/index.ts', import.meta.url)
      ),
    },
  },
})
