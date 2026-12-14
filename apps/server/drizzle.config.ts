import type { Config } from 'drizzle-kit'

export default {
  dialect: 'sqlite',
  // The compiled output, not the source. drizzle-kit transpiles to CJS and
  // cannot resolve the `.js` extensions our ESM sources use on each other, so
  // `db:generate` builds first — see this package's scripts.
  schema: './dist/db/schema/index.js',
  out: './src/db/migrations',
  dbCredentials: { url: process.env.DB_FILE ?? 'turing.db' },
} satisfies Config
