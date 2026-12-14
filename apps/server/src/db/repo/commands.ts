import type { CommandRecord, CommandStatus } from '@turing/shared'
import { desc, eq } from 'drizzle-orm'

import type { Db } from '../open.js'
import { type CommandRow, commands } from '../schema/index.js'
import { utcNow } from './time.js'

const toRecord = (row: CommandRow): CommandRecord => ({
  id: row.id,
  chargerId: row.chargerId,
  action: row.action,
  requestPayload: row.requestPayload,
  status: row.status as CommandStatus,
  responsePayload: row.responsePayload,
  errorCode: row.errorCode,
  errorDescription: row.errorDescription,
  createdAt: row.createdAt,
  resolvedAt: row.resolvedAt,
  durationMs: row.durationMs,
})

/**
 * Open a command row before the call goes out.
 *
 * Written at queue time, not answer time, so a charger that never answers
 * still leaves evidence that we asked — which is the whole point of the
 * onboarding checklist.
 */
export const openCommand = (
  db: Db,
  input: {
    chargerId: number
    action: string
    requestPayload: unknown
    onboardingRunId?: string
    at?: Date
  }
): number => {
  const row = db
    .insert(commands)
    .values({
      chargerId: input.chargerId,
      action: input.action,
      requestPayload: JSON.stringify(input.requestPayload),
      status: 'Pending',
      onboardingRunId: input.onboardingRunId ?? null,
      createdAt: utcNow(input.at ?? new Date()),
    })
    .returning({ id: commands.id })
    .get()
  if (row == null) {
    throw new Error(`insert of command '${input.action}' returned no row`)
  }
  return row.id
}

export interface CommandOutcome {
  readonly status: Exclude<CommandStatus, 'Pending'>
  readonly responsePayload?: unknown
  readonly errorCode?: string
  readonly errorDescription?: string
  readonly durationMs?: number
  readonly at?: Date
}

export const resolveCommand = (db: Db, id: number, outcome: CommandOutcome): void => {
  db.update(commands)
    .set({
      status: outcome.status,
      responsePayload:
        outcome.responsePayload === undefined ? null : JSON.stringify(outcome.responsePayload),
      errorCode: outcome.errorCode ?? null,
      errorDescription: outcome.errorDescription ?? null,
      durationMs: outcome.durationMs ?? null,
      resolvedAt: utcNow(outcome.at ?? new Date()),
    })
    .where(eq(commands.id, id))
    .run()
}

export const listCommands = (db: Db, chargerId: number, limit = 100): CommandRecord[] =>
  db
    .select()
    .from(commands)
    .where(eq(commands.chargerId, chargerId))
    .orderBy(desc(commands.id))
    .limit(limit)
    .all()
    .map(toRecord)

export const listOnboardingRun = (db: Db, runId: string): CommandRecord[] =>
  db
    .select()
    .from(commands)
    .where(eq(commands.onboardingRunId, runId))
    .orderBy(commands.id)
    .all()
    .map(toRecord)

export const findCommand = (db: Db, id: number): CommandRecord | undefined => {
  const row = db.select().from(commands).where(eq(commands.id, id)).get()
  return row == null ? undefined : toRecord(row)
}
