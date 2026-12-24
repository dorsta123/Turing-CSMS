import type { TransactionStatus } from '@turing/shared'
import { and, eq, inArray, lt } from 'drizzle-orm'

import type {
  StartTransactionPort as StartTransactionPortShape,
} from '../../ocpp/handler-start-transaction.js'
import type {
  StopTransactionPort as StopTransactionPortShape,
} from '../../ocpp/handler-stop-transaction.js'
import type { Db } from '../open.js'
import * as chargerRepo from './chargers.js'
import * as commandRepo from './commands.js'
import * as idTagRepo from './id-tags.js'
import { chargers, type TransactionRow, transactions } from '../schema/index.js'
import { utcNow } from './time.js'

/** A live transaction, and the reading it opened with. */
export interface LiveTransaction {
  readonly ocppTransactionId: number
  readonly meterStart: number | null
}

export const findByOcppId = (db: Db, ocppTransactionId: number): TransactionRow | undefined =>
  db.select().from(transactions).where(eq(transactions.ocppTransactionId, ocppTransactionId)).get()

/**
 * Statuses a transaction can still be in while it has not ended.
 *
 * Both, because a charge that has only been announced is still the session this
 * connector is occupied by: a stop can arrive for it before any evidence of
 * power does, and a second StartTransaction must supersede it.
 */
const UNFINISHED: TransactionStatus[] = ['Starting', 'Active']

/**
 * The live transaction on a connector, if we believe there is one.
 *
 * Returns at most one row. An unfinished transaction is treated as unique per
 * connector, which is not enforced by a constraint but by `StartTransaction`
 * closing whatever it finds here before opening a new one — the charger is the
 * authority on what is physically happening, and a stale row must not outlive
 * the truth.
 */
export const findActiveOnConnector = (
  db: Db,
  chargerId: number,
  connectorId: number
): LiveTransaction | null => {
  const row = db
    .select()
    .from(transactions)
    .where(
      and(
        eq(transactions.chargerId, chargerId),
        eq(transactions.connectorId, connectorId),
        inArray(transactions.status, UNFINISHED)
      )
    )
    .get()
  return row == null ? null : { ocppTransactionId: row.ocppTransactionId, meterStart: row.meterStart }
}

export interface StartInput {
  readonly chargerId: number
  readonly connectorId: number
  readonly idTag: string
  readonly meterStart: number
  readonly startedAt: Date
  readonly receivedAt: Date
}

/** Opens a transaction and returns the id the charger will quote back to us. */
export const startTransaction = (db: Db, input: StartInput): number => {
  const row = db
    .insert(transactions)
    .values({
      chargerId: input.chargerId,
      connectorId: input.connectorId,
      idTag: input.idTag,
      meterStart: input.meterStart,
      startedAt: utcNow(input.startedAt),
      startedReceivedAt: utcNow(input.receivedAt),
      // What the charger told us, not what we have seen. Promoted to Active by
      // the first evidence of power — see confirmTransaction.
      status: 'Starting',
    })
    .returning({ id: transactions.ocppTransactionId })
    .get()
  if (row == null) {
    throw new Error('insert of transaction returned no row')
  }
  return row.id
}

/**
 * Record that a charge really is happening: `Starting` becomes `Active`.
 *
 * Returns whether this call was the one that changed it, so a caller can emit
 * an event exactly once however many readings arrive. The `Starting` predicate
 * is in the WHERE rather than read first and written after: two readings can
 * land in the same tick, and only one of them opened the session.
 *
 * Nothing else is touched. The evidence says power is flowing, not when the
 * charge began — `started_at` remains the charger's own timestamp.
 */
export const confirmTransaction = (db: Db, ocppTransactionId: number): boolean => {
  const result = db
    .update(transactions)
    .set({ status: 'Active' })
    .where(
      and(
        eq(transactions.ocppTransactionId, ocppTransactionId),
        eq(transactions.status, 'Starting')
      )
    )
    .run()
  return result.changes > 0
}

/**
 * Announced charges whose proof is overdue, oldest first.
 *
 * Judged by `started_received_at`, when the announcement reached us, not by
 * `started_at`, the charger's own timestamp. A charger flushing a buffered
 * StartTransaction after an outage sends the original time, which can be hours
 * old (§6.2); dating the grace period by that would abandon the session before
 * the MeterValues behind it had finished arriving.
 *
 * Only sessions on a charger that is still `Online`. Silence from a charger we
 * cannot reach is not evidence about the charge: it may be delivering power
 * perfectly well and unable to say so, buffering its readings until it
 * reconnects. Abandoning it would read our own deafness as the charger's
 * failure. The grace period simply stops running while the charger is away and
 * resumes when it is back, since what it measures is the charger having had its
 * chance to speak.
 */
export const listUnprovenBefore = (db: Db, before: Date): number[] =>
  db
    .select({ id: transactions.ocppTransactionId })
    .from(transactions)
    .innerJoin(chargers, eq(chargers.id, transactions.chargerId))
    .where(
      and(
        eq(transactions.status, 'Starting'),
        lt(transactions.startedReceivedAt, utcNow(before)),
        eq(chargers.connectionStatus, 'Online')
      )
    )
    .orderBy(transactions.ocppTransactionId)
    .all()
    .map(row => row.id)

/**
 * Give up on an announced charge: `Starting` becomes `Abandoned`.
 *
 * Guarded on `Starting` in the WHERE, so a session that proved itself between
 * the sweep's SELECT and this UPDATE is not abandoned on the strength of a
 * reading that had already arrived.
 */
export const abandonTransaction = (db: Db, ocppTransactionId: number): boolean => {
  const result = db
    .update(transactions)
    .set({ status: 'Abandoned' })
    .where(
      and(
        eq(transactions.ocppTransactionId, ocppTransactionId),
        eq(transactions.status, 'Starting')
      )
    )
    .run()
  return result.changes > 0
}

export interface CompleteInput {
  readonly ocppTransactionId: number
  readonly meterStop: number
  readonly stoppedAt: Date
  readonly receivedAt: Date
  readonly stopReason: string | null
  readonly energyWh: number | null
}

export const completeTransaction = (db: Db, input: CompleteInput): void => {
  db.update(transactions)
    .set({
      meterStop: input.meterStop,
      stoppedAt: utcNow(input.stoppedAt),
      stoppedReceivedAt: utcNow(input.receivedAt),
      stopReason: input.stopReason,
      energyWh: input.energyWh,
      status: 'Completed',
    })
    .where(eq(transactions.ocppTransactionId, input.ocppTransactionId))
    .run()
}

/**
 * Close a transaction superseded by a new one on the same connector (D11).
 *
 * Which ending it gets depends on what we knew of it, and the two are different
 * facts rather than degrees of the same one:
 *
 * - `Starting` → `Abandoned`. The charge point announced this session and
 *   nothing ever proved it began. A second announcement on the same connector
 *   is as close to a retraction as §4.8 allows, so the row records a charge
 *   that never happened.
 * - `Active` → `Orphaned`. This one demonstrably *was* charging, and we have
 *   simply lost track of how it ended.
 *
 * Nothing is written to `meter_stop`, `stopped_at` or `energy_wh` either way:
 * we do not know them, and a guess here would be indistinguishable from a
 * measurement. The row stays rather than being deleted — a charge point
 * claiming starts it cannot honour is worth being able to see.
 */
export const closeSuperseded = (db: Db, ocppTransactionId: number): void => {
  const row = findByOcppId(db, ocppTransactionId)
  if (row == null) return
  db.update(transactions)
    .set({ status: row.status === 'Starting' ? 'Abandoned' : 'Orphaned' })
    .where(eq(transactions.ocppTransactionId, ocppTransactionId))
    .run()
}

export interface OrphanedStopInput {
  readonly chargerId: number
  readonly ocppTransactionId: number
  readonly meterStop: number
  readonly stoppedAt: Date
  readonly receivedAt: Date
  readonly stopReason: string | null
  readonly idTag: string | null
}

/**
 * Write down a stop for a transaction we never issued.
 *
 * The charger's own id is used as the primary key rather than a fresh one, so
 * the row *is* the transaction the charger is talking about and a later frame
 * quoting the same id finds it. SQLite's AUTOINCREMENT keeps the sequence above
 * whatever was inserted, so this cannot collide with a future allocation.
 *
 * `connector_id` and `meter_start` stay null. StopTransaction does not say which
 * connector it was, and inferring one from recent connector status would write a
 * guess into a column that reads like a fact.
 */
export const recordOrphanedStop = (db: Db, input: OrphanedStopInput): number => {
  const existing = findByOcppId(db, input.ocppTransactionId)
  if (existing != null) {
    if (existing.stoppedAt != null) {
      // Genuinely a replayed frame: this transaction already has an ending, so
      // there is nothing here we do not already know. §4.3 step 4: tell the
      // charger we heard it and change nothing.
      return existing.ocppTransactionId
    }

    // A row with no ending is not a replay — it is a session we lost track of,
    // whose ending has only now reached us. Discarding the frame because a row
    // exists would throw away the one fact we were missing.
    //
    // Orphaned, whatever it was before. On a row already Orphaned that changes
    // nothing. On an Abandoned one it is a correction: Abandoned claims the
    // charge never began, and this frame is the charger stating that it did
    // and has ended — the only frame that can disprove an abandonment. Left
    // alone, the row would read "never began" beside the watt-hours it is
    // recorded as having delivered. Not Completed either way: we know how it
    // ended but never watched it happen, and Completed would claim a session
    // we followed throughout.
    db.update(transactions)
      .set({
        status: 'Orphaned',
        meterStop: input.meterStop,
        stoppedAt: utcNow(input.stoppedAt),
        stoppedReceivedAt: utcNow(input.receivedAt),
        stopReason: input.stopReason,
        // Both readings are the charger's own, so the difference is measured
        // rather than inferred. Null meter_start still means null energy.
        energyWh: existing.meterStart == null ? null : input.meterStop - existing.meterStart,
      })
      .where(eq(transactions.ocppTransactionId, input.ocppTransactionId))
      .run()
    return existing.ocppTransactionId
  }

  const row = db
    .insert(transactions)
    .values({
      ocppTransactionId: input.ocppTransactionId,
      chargerId: input.chargerId,
      idTag: input.idTag,
      meterStop: input.meterStop,
      stoppedAt: utcNow(input.stoppedAt),
      stoppedReceivedAt: utcNow(input.receivedAt),
      stopReason: input.stopReason,
      status: 'Orphaned',
    })
    .returning({ id: transactions.ocppTransactionId })
    .get()
  if (row == null) {
    throw new Error('insert of orphaned transaction returned no row')
  }
  return row.id
}

/**
 * The ports the StartTransaction and StopTransaction handlers need, bound to a
 * database.
 *
 * The handlers speak in charger identities because that is what a connection
 * knows; the table speaks in charger ids. Resolving between the two is this
 * adapter's whole job, and it is deliberately not the handler's — a handler
 * that knew about foreign keys would be untestable without a database.
 */
export const startPort = (db: Db): StartTransactionPortShape => ({
  authorize: idTag => idTagRepo.statusFor(db, idTag),
  findActiveOnConnector: (identity, connectorId) => {
    const charger = chargerRepo.findChargerByIdentity(db, identity)
    return charger == null ? null : findActiveOnConnector(db, charger.id, connectorId)
  },
  closeSuperseded: ocppTransactionId => {
    closeSuperseded(db, ocppTransactionId)
  },
  markRemoteStartFulfilled: (identity, connectorId) => {
    const charger = chargerRepo.findChargerByIdentity(db, identity)
    if (charger != null) {
      commandRepo.markRemoteStartFulfilled(db, charger.id, connectorId)
    }
  },
  startTransaction: input => {
    const charger = chargerRepo.findChargerByIdentity(db, input.identity)
    if (charger == null) {
      // The connection was authenticated against a charger row, so this cannot
      // happen from the wire. If it ever does, failing loudly beats writing a
      // transaction against a charger that does not exist.
      throw new Error(`no charger '${input.identity}' to open a transaction against`)
    }
    return startTransaction(db, {
      chargerId: charger.id,
      connectorId: input.connectorId,
      idTag: input.idTag,
      meterStart: input.meterStart,
      startedAt: input.startedAt,
      receivedAt: input.receivedAt,
    })
  },
})

export const stopPort = (db: Db): StopTransactionPortShape => ({
  findActive: ocppTransactionId => {
    const row = findByOcppId(db, ocppTransactionId)
    // A session still only announced counts: the stop is itself proof it was
    // real, since a charge point does not report the end of something that
    // never began. Only a transaction that has already ended is excluded.
    return row == null || !UNFINISHED.includes(row.status as TransactionStatus)
      ? null
      : { ocppTransactionId: row.ocppTransactionId, meterStart: row.meterStart }
  },
  recordOrphanedStop: input => {
    const charger = chargerRepo.findChargerByIdentity(db, input.identity)
    if (charger == null) {
      throw new Error(`no charger '${input.identity}' to record an orphaned stop against`)
    }
    const existing = findByOcppId(db, input.ocppTransactionId)
    recordOrphanedStop(db, {
      chargerId: charger.id,
      ocppTransactionId: input.ocppTransactionId,
      meterStop: input.meterStop,
      stoppedAt: input.stoppedAt,
      receivedAt: input.receivedAt,
      stopReason: input.stopReason,
      idTag: input.idTag,
    })
    // Decided from the row as it was before the write: afterwards every row has
    // an ending and none of these three can be told apart.
    if (existing == null) return 'OrphanCreated'
    return existing.stoppedAt == null ? 'StopAbsorbed' : 'AlreadyStopped'
  },
  completeTransaction: input => {
    completeTransaction(db, input)
  },
  markRemoteStopFulfilled: ocppTransactionId => {
    commandRepo.markRemoteStopFulfilled(db, ocppTransactionId)
  },
})
