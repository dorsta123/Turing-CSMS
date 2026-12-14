import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { migrate } from 'drizzle-orm/better-sqlite3/migrator'

import type { Db } from './open.js'

/**
 * Where the .sql files live, resolved from this module rather than the working
 * directory, so it is right whether we are running from `src` under tsx or
 * from `dist` after a build. `copy-assets.mjs` is what puts them in `dist`.
 */
export const migrationsFolder = join(fileURLToPath(new URL('.', import.meta.url)), 'migrations')

/**
 * Bring a database up to the current schema.
 *
 * Idempotent: drizzle records what it has applied in its own table, so calling
 * this on every boot is the intended use, and calling it twice does nothing.
 */
export const applyMigrations = (db: Db): void => {
  migrate(db, { migrationsFolder })
}
