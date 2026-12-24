import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { nowUtc } from './sql-helpers.js'

/**
 * What happened, in order, at the level an operator would care about.
 *
 * Distinct from `ocpp_messages`, which is the wire: this is the domain. A
 * heartbeat is a frame; a session completing is an event.
 *
 * `seq` is the contract. An agent reading this log holds a cursor and asks for
 * what came after it, because an agent is not listening while it thinks — it
 * wakes, reads, acts, and sleeps, and a live stream would lose everything that
 * happened in between. The autoincrement key is therefore the feature, not an
 * implementation detail.
 *
 * It is also the only record of what the agent knew and when it knew it, which
 * is the one thing that makes a bad decision debuggable after the fact.
 */
export const domainEvents = sqliteTable(
  'domain_events',
  {
    /** The cursor. Monotonic, gapless enough to compare, never reused. */
    seq: integer('seq').primaryKey({ autoIncrement: true }),

    type: text('type').notNull(),

    /** Domain time: when the thing happened, by the best clock we have. */
    occurredAt: text('occurred_at').notNull(),
    /** Ours: when we wrote it down. */
    recordedAt: text('recorded_at').notNull().default(nowUtc),

    chargerId: integer('charger_id'),
    ocppTransactionId: integer('ocpp_transaction_id'),

    /** JSON. The event's own detail, which differs per type. */
    payload: text('payload').notNull().default('{}'),
  },
  table => [
    index('domain_events_by_charger').on(table.chargerId, table.seq),
    index('domain_events_by_type').on(table.type, table.seq),
  ]
)

export type DomainEventRow = typeof domainEvents.$inferSelect
export type NewDomainEventRow = typeof domainEvents.$inferInsert
