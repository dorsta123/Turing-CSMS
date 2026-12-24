import { ID_TAG_STATUSES } from '@turing/shared'
import { check, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { nowUtc, oneOf } from './sql-helpers.js'

/**
 * The tokens allowed to start a charge.
 *
 * Deliberately thin: a status and a label. OCPP's expiry dates and parent-tag
 * grouping are real features of the protocol that have no bearing on what this
 * system is for, and modelling them would mean maintaining behaviour nothing
 * exercises.
 *
 * A tag absent from this table is refused. That is why the table exists at
 * all — a refusal that can be explained is worth more here than one more
 * accepted session.
 */
export const idTags = sqliteTable(
  'id_tags',
  {
    idTag: text('id_tag').primaryKey(),
    status: text('status').notNull().default('Accepted'),
    /** Whose token this is, for an operator reading a denial. */
    label: text('label'),
    createdAt: text('created_at').notNull().default(nowUtc),
  },
  table => [check('id_tags_status', oneOf(table.status, ID_TAG_STATUSES))]
)

export type IdTagRow = typeof idTags.$inferSelect
export type NewIdTagRow = typeof idTags.$inferInsert
