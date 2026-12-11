import { COMMAND_STATUSES } from '@turing/shared'
import { sql } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { chargers } from './chargers.js'
import { nowUtc, oneOf } from './sql-helpers.js'

/**
 * Every call we made to a charger, and what came back.
 *
 * This is the record the onboarding checklist is drawn from, so a row exists
 * from the moment a call is queued — `Pending` — rather than being written
 * once an answer arrives. A charger that never answers therefore still leaves
 * evidence that we asked.
 *
 * Payloads are stored as JSON text. They are a charger's words, not our
 * schema, and the useful question of them is always "what exactly was sent",
 * which a normalised form would lose.
 */
export const commands = sqliteTable(
  'commands',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),

    chargerId: integer('charger_id')
      .notNull()
      .references(() => chargers.id, { onDelete: 'cascade' }),

    action: text('action').notNull(),
    requestPayload: text('request_payload').notNull(),
    status: text('status').notNull().default('Pending'),

    responsePayload: text('response_payload'),
    /** The charger's own CALLERROR code, when it refused at the RPC level. */
    errorCode: text('error_code'),
    errorDescription: text('error_description'),

    /**
     * Set when this call was part of an onboarding run, so the checklist can
     * show one run rather than every call ever made to the charger.
     */
    onboardingRunId: text('onboarding_run_id'),

    createdAt: text('created_at').notNull().default(nowUtc),
    resolvedAt: text('resolved_at'),
    durationMs: integer('duration_ms'),
  },
  table => [
    check('commands_status', oneOf(table.status, COMMAND_STATUSES)),
    check('commands_action_not_blank', sql`length(trim(${table.action})) > 0`),
    // The two questions asked of this table: one charger's history, newest
    // first, and the steps of one onboarding run.
    index('commands_by_charger').on(table.chargerId, table.createdAt),
    index('commands_by_run').on(table.onboardingRunId),
  ]
)

export type CommandRow = typeof commands.$inferSelect
export type NewCommandRow = typeof commands.$inferInsert
