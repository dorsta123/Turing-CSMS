import type { CommandRecord, CommandResolution, CommandStatus } from '@turing/shared'
import { and, desc, eq } from 'drizzle-orm'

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
  approvedAt: row.approvedAt,
  approvedBy: row.approvedBy,
  fulfilledAt: row.fulfilledAt,
  ocppTransactionId: row.ocppTransactionId,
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
  readonly status: CommandResolution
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

/**
 * Write down a command that a person has not yet agreed to.
 *
 * The same row the dispatch will later use, not a separate proposal: an
 * operator asking "what was asked of this charger, and what came of it" should
 * find one history, and a command that was proposed and refused is part of that
 * history. It is also why the id answered at propose time stays valid — whoever
 * sent it can follow that id to the end, whatever the end turns out to be.
 */
export const proposeCommand = (
  db: Db,
  input: {
    chargerId: number
    action: string
    requestPayload: unknown
    ocppTransactionId?: number
    at?: Date
  }
): number => {
  const row = db
    .insert(commands)
    .values({
      chargerId: input.chargerId,
      action: input.action,
      requestPayload: JSON.stringify(input.requestPayload),
      status: 'PendingApproval',
      ocppTransactionId: input.ocppTransactionId ?? null,
      createdAt: utcNow(input.at ?? new Date()),
    })
    .returning({ id: commands.id })
    .get()
  if (row == null) {
    throw new Error(`insert of proposed command '${input.action}' returned no row`)
  }
  return row.id
}

/**
 * Record a person's agreement, and hand the row back to the dispatch.
 *
 * Conditional on the row still being `PendingApproval`, and reporting whether
 * it matched: approval is the one write here that must not happen twice, and a
 * check-then-write in the route would leave a window between the two. SQLite
 * runs this statement alone, so the condition and the write cannot be separated.
 */
export const approveCommand = (
  db: Db,
  id: number,
  input: { by?: string, at?: Date } = {}
): boolean => {
  const updated = db
    .update(commands)
    .set({
      status: 'Pending',
      approvedAt: utcNow(input.at ?? new Date()),
      approvedBy: input.by ?? null,
    })
    .where(and(eq(commands.id, id), eq(commands.status, 'PendingApproval')))
    .returning({ id: commands.id })
    .all()
  return updated.length === 1
}

/** Refuse a proposed command, for good. Same conditional write as approval. */
export const rejectCommand = (db: Db, id: number, input: { at?: Date } = {}): boolean => {
  const at = input.at ?? new Date()
  const updated = db
    .update(commands)
    .set({ status: 'Rejected', resolvedAt: utcNow(at) })
    .where(and(eq(commands.id, id), eq(commands.status, 'PendingApproval')))
    .returning({ id: commands.id })
    .all()
  return updated.length === 1
}

/**
 * Credit the remote stop that asked for this transaction to end.
 *
 * Only a command that was actually sent can be credited, which is why this
 * matches on `Accepted` rather than on any row naming the transaction. A
 * command still waiting for a person was never sent, so a charge ending while
 * it waits is a coincidence — crediting it would claim the gate had an effect
 * it never had, and would let an operator believe their approval did something.
 *
 * Silent when nothing matches. A charger stopping on its own is the ordinary
 * case and is not a failure of anything.
 */
export const markRemoteStopFulfilled = (
  db: Db,
  ocppTransactionId: number,
  input: { at?: Date } = {}
): void => {
  db.update(commands)
    .set({ status: 'Fulfilled', fulfilledAt: utcNow(input.at ?? new Date()) })
    .where(
      and(
        eq(commands.ocppTransactionId, ocppTransactionId),
        eq(commands.action, 'RemoteStopTransaction'),
        eq(commands.status, 'Accepted')
      )
    )
    .run()
}

/**
 * How long after a charger accepts a remote start we will still believe a new
 * charge came from it.
 *
 * A window is needed because nothing in OCPP ties a StartTransaction back to
 * the RemoteStartTransaction that asked for it — there is no correlation id,
 * only a charge that begins. Without a bound, a remote start accepted this
 * morning would be credited by somebody plugging their own car in tonight, and
 * the command history would claim an effect it never had.
 *
 * Two minutes is a guess, not a measurement: long enough for a charge point to
 * unlock, wake a car and report, short enough that a coincidence is unlikely.
 */
export const REMOTE_START_FULFILMENT_WINDOW_MS = 120_000

/**
 * Credit the remote start that asked this connector to begin charging.
 *
 * Matching is done in TypeScript rather than SQL because the connector lives
 * inside the stored request payload, and a command that named no connector is a
 * match for any of them: omitting it leaves the choice to the charge point,
 * which is the whole reason the field is optional.
 *
 * The most recent candidate wins. Two accepted starts inside two minutes is a
 * situation no honest rule resolves, and the later one is the better guess.
 */
export const markRemoteStartFulfilled = (
  db: Db,
  chargerId: number,
  connectorId: number,
  input: { at?: Date; windowMs?: number } = {}
): void => {
  const at = input.at ?? new Date()
  const windowMs = input.windowMs ?? REMOTE_START_FULFILMENT_WINDOW_MS
  const earliest = new Date(at.getTime() - windowMs)

  const candidates = db
    .select()
    .from(commands)
    .where(
      and(
        eq(commands.chargerId, chargerId),
        eq(commands.action, 'RemoteStartTransaction'),
        eq(commands.status, 'Accepted')
      )
    )
    .orderBy(desc(commands.id))
    .all()

  for (const row of candidates) {
    if (row.resolvedAt == null || new Date(row.resolvedAt) < earliest) continue

    let asked: { connectorId?: unknown }
    try {
      asked = JSON.parse(row.requestPayload) as { connectorId?: unknown }
    } catch {
      // A payload we cannot read is not a payload we can match on.
      continue
    }
    if (typeof asked.connectorId === 'number' && asked.connectorId !== connectorId) continue

    db.update(commands)
      .set({ status: 'Fulfilled', fulfilledAt: utcNow(at) })
      .where(eq(commands.id, row.id))
      .run()
    return
  }
}
