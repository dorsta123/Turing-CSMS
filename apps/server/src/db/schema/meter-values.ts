import { index, integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { chargers } from './chargers.js'
import { nowUtc } from './sql-helpers.js'
import { transactions } from './transactions.js'

/**
 * Every sampled value a charger has sent, one row per value.
 *
 * Tall rather than wide, because OCPP's `sampledValue[]` is open-ended: the
 * measurand list is long, values arrive per phase, and a column per measurand
 * would silently drop the first thing we had not anticipated. The common
 * queries are served by the `meter_readings` view instead, which pivots the two
 * measurands anything actually charts.
 *
 * The transaction reference is nullable on purpose. A charger can send readings
 * for a transaction we do not know — same replay and restart cases that produce
 * orphans — and storing them unattached is better than discarding a measurement
 * we were given.
 */
export const meterValues = sqliteTable(
  'meter_values',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),

    ocppTransactionId: integer('ocpp_transaction_id').references(
      () => transactions.ocppTransactionId,
      { onDelete: 'cascade' }
    ),

    chargerId: integer('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),

    connectorId: integer('connector_id'),

    /** The charger's clock. */
    sampledAt: text('sampled_at').notNull(),
    /** Ours. */
    receivedAt: text('received_at').notNull().default(nowUtc),

    /** Defaults to Energy.Active.Import.Register, as OCPP does when omitted. */
    measurand: text('measurand').notNull(),
    phase: text('phase'),
    unit: text('unit'),
    context: text('context'),
    location: text('location'),

    /**
     * REAL, though OCPP sends the value as a string. Readings are numbers and
     * every question asked of them is arithmetic; keeping the string would push
     * the parse into every caller.
     */
    value: real('value').notNull(),
  },
  table => [
    index('meter_values_by_transaction').on(table.ocppTransactionId, table.sampledAt),
    index('meter_values_by_charger').on(table.chargerId, table.sampledAt),
  ]
)

export type MeterValueRow = typeof meterValues.$inferSelect
export type NewMeterValueRow = typeof meterValues.$inferInsert
