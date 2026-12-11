import { CONNECTION_STATUSES, REGISTRATION_STATUSES } from '@turing/shared'
import { sql } from 'drizzle-orm'
import { check, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { isBoolean, nowUtc, oneOf } from './sql-helpers.js'

/**
 * One row per charge point the operator has told us about.
 *
 * Timestamps are TEXT in ISO-8601 UTC rather than integers, for two reasons:
 * chargers send us ISO-8601 and storing what they sent means no conversion can
 * corrupt it, and the format sorts lexicographically, so `order by last_seen_at`
 * is correct without parsing. §6.3 requires UTC throughout.
 */
export const chargers = sqliteTable(
  'chargers',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),

    /**
     * The OCPP identity from the WebSocket URL. Unique and immutable: it is
     * configured into the physical charger, so changing it here would simply
     * orphan the row. Compared case-sensitively — an OCPP identity is opaque.
     */
    identity: text('identity').notNull().unique(),

    /**
     * scrypt hash of the Basic-auth password, with its salt and parameters.
     * The password itself is shown once at creation and never stored.
     */
    authKeyHash: text('auth_key_hash').notNull(),

    registrationStatus: text('registration_status').notNull().default('Pending'),
    connectionStatus: text('connection_status').notNull().default('NeverSeen'),

    /** What the charger reported, which may differ from what was expected. */
    vendor: text('vendor'),
    model: text('model'),
    serialNumber: text('serial_number'),
    firmwareVersion: text('firmware_version'),

    connectorCount: integer('connector_count').notNull().default(1),
    heartbeatIntervalS: integer('heartbeat_interval_s').notNull().default(300),

    /** Set when the onboarding sequence last ran to completion. */
    onboardedAt: text('onboarded_at'),

    /**
     * Raised when a ChangeConfiguration answered RebootRequired. The charger
     * is reset, and its next BootNotification runs the sequence again from the
     * start — which is why this is a flag and not a resume point.
     */
    needsOnboarding: integer('needs_onboarding', { mode: 'boolean' })
      .notNull()
      .default(false),

    /** Touched by every inbound frame, not only heartbeats (§4). */
    lastSeenAt: text('last_seen_at'),
    createdAt: text('created_at').notNull().default(nowUtc),
  },
  table => [
    check('chargers_registration_status', oneOf(table.registrationStatus, REGISTRATION_STATUSES)),
    check('chargers_connection_status', oneOf(table.connectionStatus, CONNECTION_STATUSES)),
    check('chargers_needs_onboarding', isBoolean(table.needsOnboarding)),
    check('chargers_connector_count', sql`${table.connectorCount} between 1 and 64`),
    check('chargers_heartbeat_interval', sql`${table.heartbeatIntervalS} between 10 and 86400`),
    check('chargers_identity_not_blank', sql`length(trim(${table.identity})) > 0`),
  ]
)

export type ChargerRow = typeof chargers.$inferSelect
export type NewChargerRow = typeof chargers.$inferInsert
