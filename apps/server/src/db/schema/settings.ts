import { sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { nowUtc } from './sql-helpers.js'

/**
 * Global switches, as a key-value table rather than a one-row table.
 *
 * A single row with one column per setting needs a migration for every new
 * switch; this needs none. Values are JSON text so a setting can later be
 * something other than a boolean without changing the shape.
 */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: text('updated_at').notNull().default(nowUtc),
})

export type SettingRow = typeof settings.$inferSelect
