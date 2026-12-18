import type { ConnectorRecord, ConnectorStatus } from '@turing/shared'
import { and, eq } from 'drizzle-orm'

import type { Db } from '../open.js'
import { type ConnectorRow, connectors } from '../schema/index.js'
import { utcNow } from './time.js'

const toRecord = (row: ConnectorRow): ConnectorRecord => ({
  chargerId: row.chargerId,
  connectorNumber: row.connectorNumber,
  status: row.status as ConnectorStatus | null,
  errorCode: row.errorCode,
  info: row.info,
  reportedAt: row.reportedAt,
  receivedAt: row.receivedAt,
})

/**
 * Create the rows for a new charger: connector 0 plus one per socket.
 *
 * They exist before the charger has ever spoken, with a null status, so the
 * operator sees the shape they asked for rather than an empty panel. The
 * charger's own StatusNotifications fill them in.
 */
export const createConnectorRows = (db: Db, chargerId: number, connectorCount: number): void => {
  const rows = Array.from({ length: connectorCount + 1 }, (_unused, connectorNumber) => ({
    chargerId,
    connectorNumber,
  }))
  db.insert(connectors).values(rows).run()
}

export interface StatusUpdate {
  readonly status: ConnectorStatus
  readonly errorCode: string
  readonly info?: string
  readonly vendorId?: string
  readonly vendorErrorCode?: string
  /** The charger's own timestamp, which is the event time (§6.2). */
  readonly reportedAt: Date
  /** When it reached us. Stored separately and never used as event time. */
  readonly receivedAt: Date
}

/**
 * Record a status report, creating the row if the charger has a connector we
 * were not told about.
 *
 * Upserting rather than updating matters: a charger may report more connectors
 * than the operator entered, and refusing the report would lose real
 * information in favour of a guess typed into a form. The mismatch is
 * reconciled by the caller, which can see both numbers.
 */
export const recordConnectorStatus = (
  db: Db,
  chargerId: number,
  connectorNumber: number,
  update: StatusUpdate
): void => {
  const values = {
    status: update.status,
    errorCode: update.errorCode,
    info: update.info ?? null,
    vendorId: update.vendorId ?? null,
    vendorErrorCode: update.vendorErrorCode ?? null,
    reportedAt: utcNow(update.reportedAt),
    receivedAt: utcNow(update.receivedAt),
  }
  db.insert(connectors)
    .values({ chargerId, connectorNumber, ...values })
    .onConflictDoUpdate({ target: [connectors.chargerId, connectors.connectorNumber], set: values })
    .run()
}

/**
 * Connector 0 first, then the sockets in order.
 *
 * The `orderBy` is currently redundant and cannot be caught by a mutation
 * test: filtering on `charger_id` makes SQLite search the composite primary-key
 * index, which already yields rows sorted by connector number. It stays
 * because that is a property of the query plan rather than a promise — a
 * different predicate or index would return insertion order instead.
 */
export const listConnectors = (db: Db, chargerId: number): ConnectorRecord[] =>
  db
    .select()
    .from(connectors)
    .where(eq(connectors.chargerId, chargerId))
    .orderBy(connectors.connectorNumber)
    .all()
    .map(toRecord)

/**
 * Every connector of every charger, for the fleet table.
 *
 * One query rather than one per charger: a fleet of fifty would otherwise be
 * fifty statements per page load, and the whole table is a few hundred rows on
 * a local file.
 */
export const listAllConnectors = (db: Db): ConnectorRecord[] =>
  db
    .select()
    .from(connectors)
    .orderBy(connectors.chargerId, connectors.connectorNumber)
    .all()
    .map(toRecord)

export const findConnector = (
  db: Db,
  chargerId: number,
  connectorNumber: number
): ConnectorRecord | undefined => {
  const row = db
    .select()
    .from(connectors)
    .where(and(eq(connectors.chargerId, chargerId), eq(connectors.connectorNumber, connectorNumber)))
    .get()
  return row == null ? undefined : toRecord(row)
}
