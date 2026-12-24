import { asc, gt } from 'drizzle-orm'

import type { Db } from '../open.js'
import { type DomainEventRow, domainEvents } from '../schema/index.js'
import { utcNow } from './time.js'

/** What happened, as the caller knows it. */
export interface NewDomainEvent {
  readonly type: string
  /**
   * Domain time: when the thing happened, by the best clock available — which
   * for anything a charger told us is the charger's own. Not our receipt time,
   * which the column default records separately.
   */
  readonly occurredAt: Date
  readonly chargerId?: number
  readonly ocppTransactionId?: number
  readonly payload?: unknown
}

/**
 * Write one event down and hand back its cursor.
 *
 * The sequence number is returned rather than discarded because it is the only
 * thing a reader can hold on to: an agent that has caught up remembers a
 * number, not a timestamp. Timestamps collide and arrive out of order — two
 * chargers can report the same instant, and a replayed frame reports one long
 * past — so they cannot order a log that something is paging through.
 */
export const appendEvent = (db: Db, event: NewDomainEvent): number => {
  const row = db
    .insert(domainEvents)
    .values({
      type: event.type,
      occurredAt: utcNow(event.occurredAt),
      chargerId: event.chargerId ?? null,
      ocppTransactionId: event.ocppTransactionId ?? null,
      payload: JSON.stringify(event.payload ?? {}),
    })
    .returning({ seq: domainEvents.seq })
    .get()

  if (row == null) {
    throw new Error(`insert of domain event '${event.type}' returned no row`)
  }
  return row.seq
}

/**
 * One event as a reader sees it.
 *
 * `payload` is parsed here rather than handed over as text: every caller wants
 * the object, and leaving the parse to them means each one decides separately
 * what a malformed payload does.
 */
export interface DomainEventRecord {
  readonly seq: number
  readonly type: string
  readonly occurredAt: string
  readonly recordedAt: string
  readonly chargerId: number | null
  readonly ocppTransactionId: number | null
  readonly payload: unknown
}

/** Nobody paging a log wants the whole of it, and an agent least of all. */
export const DEFAULT_EVENT_PAGE = 100
export const MAX_EVENT_PAGE = 500

export interface EventCursor {
  /** Exclusive: the last seq the reader has already dealt with. */
  readonly since: number
  readonly limit?: number
}

const toRecord = (row: DomainEventRow): DomainEventRecord => ({
  seq: row.seq,
  type: row.type,
  occurredAt: row.occurredAt,
  recordedAt: row.recordedAt,
  chargerId: row.chargerId,
  ocppTransactionId: row.ocppTransactionId,
  payload: parsePayload(row.payload),
})

/**
 * A payload we cannot parse becomes null rather than throwing.
 *
 * The event still happened and its type, time and subject are all intact; the
 * detail being unreadable is not a reason to make the whole page unreadable.
 */
const parsePayload = (raw: string): unknown => {
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * The events after a cursor, oldest first.
 *
 * Ascending because a reader is replaying history forward and advancing its
 * own position as it goes; newest-first would mean holding the whole page to
 * find out where to resume.
 */
export const readEventsSince = (db: Db, cursor: EventCursor): DomainEventRecord[] => {
  const limit = Math.min(Math.max(cursor.limit ?? DEFAULT_EVENT_PAGE, 1), MAX_EVENT_PAGE)
  return db
    .select()
    .from(domainEvents)
    .where(gt(domainEvents.seq, cursor.since))
    .orderBy(asc(domainEvents.seq))
    .limit(limit)
    .all()
    .map(toRecord)
}
