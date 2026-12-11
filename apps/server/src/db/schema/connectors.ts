import { CONNECTOR_STATUSES } from '@turing/shared'
import { sql } from 'drizzle-orm'
import { check, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { chargers } from './chargers.js'
import { oneOf } from './sql-helpers.js'

/**
 * One row per connector, plus a row for connector 0.
 *
 * Connector 0 is the charge point itself rather than a socket, so a charger
 * with two sockets has three rows. Keeping it as a row rather than a set of
 * columns on `chargers` means the status logic has no special case — PLAN's
 * open question 2, answered in favour of uniformity.
 *
 * The primary key is `(charger_id, connector_number)`, so a charger cannot
 * end up with two rows for one socket however many StatusNotifications it
 * replays after an outage.
 */
export const connectors = sqliteTable(
  'connectors',
  {
    chargerId: integer('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),

    connectorNumber: integer('connector_number').notNull(),

    /** Null until the charger has reported anything for this connector. */
    status: text('status'),
    errorCode: text('error_code'),
    info: text('info'),
    vendorId: text('vendor_id'),
    vendorErrorCode: text('vendor_error_code'),

    /**
     * The charger's own timestamp, which is the event time. A charger that was
     * offline flushes its buffer on reconnect with the original timestamps, so
     * this can be hours older than `received_at` (§6.2).
     */
    reportedAt: text('reported_at'),
    /** When the report reached us. Never used as the event time. */
    receivedAt: text('received_at'),
  },
  table => [
    primaryKey({ columns: [table.chargerId, table.connectorNumber] }),
    check('connectors_status', sql`${table.status} is null or ${oneOf(table.status, CONNECTOR_STATUSES)}`),
    check('connectors_number_not_negative', sql`${table.connectorNumber} >= 0`),
  ]
)

export type ConnectorRow = typeof connectors.$inferSelect
export type NewConnectorRow = typeof connectors.$inferInsert
