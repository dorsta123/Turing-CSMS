import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { db } from './index.js'

migrate(db, {
  migrationsFolder: join(dirname(fileURLToPath(import.meta.url)), 'migrations'),
})
console.log('migrations applied')
