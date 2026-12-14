import { sql } from 'drizzle-orm'
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { chargers } from './chargers.js'
import { isBoolean, nowUtc } from './sql-helpers.js'

/**
 * What a charger said when we asked it for its configuration.
 *
 * Every charger supports a different subset of OCPP's configuration keys and
 * exposes vendor keys of its own, so this cannot be a fixed set of columns.
 * `readonly` is the charger's own answer and is why the onboarding sequence
 * can tell "we chose not to write this" from "the charger refused it".
 *
 * A key the charger reports without a value is stored with a null value
 * rather than skipped: knowing the key exists is itself information.
 */
export const chargerConfigKeys = sqliteTable(
  'charger_config_keys',
  {
    chargerId: integer('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),

    key: text('key').notNull(),
    value: text('value'),
    readonly: integer('readonly', { mode: 'boolean' }).notNull().default(false),
    readAt: text('read_at').notNull().default(nowUtc),
  },
  table => [
    primaryKey({ columns: [table.chargerId, table.key] }),
    check('config_keys_readonly', isBoolean(table.readonly)),
    check('config_keys_key_not_blank', sql`length(trim(${table.key})) > 0`),
  ]
)

export type ConfigKeyRow = typeof chargerConfigKeys.$inferSelect
export type NewConfigKeyRow = typeof chargerConfigKeys.$inferInsert
