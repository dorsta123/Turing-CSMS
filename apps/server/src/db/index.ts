import Database, { type Database as SqliteDatabase } from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'

import * as schema from './schema.js'

const file = process.env.DB_FILE ?? 'turing.db'

const sqlite: SqliteDatabase = new Database(file)
// WAL lets readers run concurrently with the single writer.
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('synchronous = NORMAL')
sqlite.pragma('foreign_keys = ON')

export const db = drizzle(sqlite, { schema })
export { schema, sqlite }
