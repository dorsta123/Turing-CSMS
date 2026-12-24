import { TRANSACTION_STATUSES } from '@turing/shared'
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { chargers } from './chargers.js'
import { nowUtc, oneOf } from './sql-helpers.js'

/**
 * One charging session, from the charger's StartTransaction to its stop.
 *
 * The primary key is the integer the charger sees. OCPP 1.6 types
 * `transactionId` as an integer and charge points reject anything else, so
 * there is no surrogate id and no UUID here — autoincrement is the allocator.
 *
 * Every time appears twice: once as the charger reported it, once as we
 * received it. Chargers replay buffered frames with their original timestamps,
 * so receipt time is not event time, and conflating the two would quietly
 * falsify every question asked of this table later.
 *
 * `energy_wh` is derived from the meter readings but stored, so a completed
 * session's energy is reproducible without re-deriving it — and so that an
 * unknowable one can be null rather than zero.
 */
export const transactions = sqliteTable(
  'transactions',
  {
    /** The id the charger was given, and the one it quotes back to us. */
    ocppTransactionId: integer('ocpp_transaction_id').primaryKey({ autoIncrement: true }),

    chargerId: integer('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),

    /** Null when unknown: a StopTransaction does not say which connector. */
    connectorId: integer('connector_id'),

    /**
     * As presented by the charger, not a foreign key. A tag we have never
     * heard of can still start a session, and we record what was used.
     */
    idTag: text('id_tag'),

    meterStart: integer('meter_start'),
    meterStop: integer('meter_stop'),

    /** The charger's clock: when this actually happened. */
    startedAt: text('started_at'),
    stoppedAt: text('stopped_at'),
    /** Ours: when we heard about it. */
    startedReceivedAt: text('started_received_at'),
    stoppedReceivedAt: text('stopped_received_at'),

    /** OCPP `Reason`, as sent. Absent on a stop that gave no reason. */
    stopReason: text('stop_reason'),

    /** `meter_stop - meter_start`, or null when either end is unknown. */
    energyWh: integer('energy_wh'),

    /**
     * Defaults to the provisional state, not the confirmed one: a row written
     * without saying which is one we know least about, and `Active` is a claim
     * that power is flowing.
     */
    status: text('status').notNull().default('Starting'),

    createdAt: text('created_at').notNull().default(nowUtc),
  },
  table => [
    check('transactions_status', oneOf(table.status, TRANSACTION_STATUSES)),
    // "What is charging right now" is the question the operator and the agent
    // both ask most, and it must stay cheap as history grows.
    index('transactions_active').on(table.status, table.chargerId),
    index('transactions_by_charger').on(table.chargerId, table.startedAt),
  ]
)

export type TransactionRow = typeof transactions.$inferSelect
export type NewTransactionRow = typeof transactions.$inferInsert
