import Database, { type Database as SqliteDatabase } from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import type { BetterSQLite3Database } from 'drizzle-orm/better-sqlite3'

import * as schema from './schema/index.js'

export type Db = BetterSQLite3Database<typeof schema>

export interface OpenDatabase {
  readonly db: Db
  readonly sqlite: SqliteDatabase
  readonly close: () => void
}

/** `:memory:` gives each test its own database, gone when the handle closes. */
export const IN_MEMORY = ':memory:'

/**
 * Open a database and put it in the state the rest of the code assumes.
 *
 * There is deliberately no module-level singleton. The process creates one of
 * these and passes it down, which is the only reason a test can run against
 * its own in-memory database without touching a file or another test's rows.
 */
export const openDatabase = (file: string): OpenDatabase => {
  const sqlite = new Database(file)

  // WAL lets readers run while the single writer works. Chargers write on
  // every frame, so a read for the UI must never block behind them.
  if (file !== IN_MEMORY) {
    sqlite.pragma('journal_mode = WAL')
  }
  // NORMAL risks losing the last commits in an OS crash but not corruption,
  // which is the right trade for telemetry we can ask a charger to resend.
  sqlite.pragma('synchronous = NORMAL')
  // Off by default in SQLite itself, though better-sqlite3 already turns it on.
  // Kept explicit, and untestable because of that: no behaviour changes if this
  // line is deleted today, so a mutation test cannot catch its removal. It is
  // here against the day the driver's default changes, because without it every
  // `references()` in the schema is decoration and a deleted charger leaves
  // orphaned rows behind.
  sqlite.pragma('foreign_keys = ON')
  // Fail instead of hanging forever if another connection holds the write lock.
  sqlite.pragma('busy_timeout = 5000')

  return {
    db: drizzle(sqlite, { schema }),
    sqlite,
    close: () => {
      sqlite.close()
    },
  }
}
