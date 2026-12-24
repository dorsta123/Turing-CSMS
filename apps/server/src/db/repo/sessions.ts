import type { ConnectionStatus, SessionRecord, TransactionStatus } from '@turing/shared'
import { sql } from 'drizzle-orm'

import type { Db } from '../open.js'

/** The shape the session query returns, in SQLite's own snake_case. */
interface SessionRow {
  ocpp_transaction_id: number
  charger_id: number
  charger_identity: string
  connector_id: number | null
  id_tag: string | null
  meter_start: number | null
  meter_stop: number | null
  energy_wh: number | null
  started_at: string | null
  stopped_at: string | null
  stop_reason: string | null
  status: string
  latest_energy_wh: number | null
  latest_power_w: number | null
  charger_connection_status: string
  charger_last_seen_at: string | null
}

const toRecord = (row: SessionRow): SessionRecord => ({
  ocppTransactionId: row.ocpp_transaction_id,
  chargerId: row.charger_id,
  chargerIdentity: row.charger_identity,
  connectorId: row.connector_id,
  idTag: row.id_tag,
  meterStart: row.meter_start,
  meterStop: row.meter_stop,
  energyWh: row.energy_wh,
  startedAt: row.started_at,
  stoppedAt: row.stopped_at,
  stopReason: row.stop_reason,
  status: row.status as TransactionStatus,
  latestEnergyWh: row.latest_energy_wh,
  latestPowerW: row.latest_power_w,
  chargerConnectionStatus: row.charger_connection_status as ConnectionStatus,
  chargerLastSeenAt: row.charger_last_seen_at,
})

/**
 * Raw SQL rather than the query builder, for one reason: `meter_readings` is a
 * hand-written view in the migration, so drizzle-kit never generated a schema
 * object for it and there is nothing to `select().from()`. Writing the join by
 * hand keeps the latest sample in the same round trip as the session, which is
 * what lets a list of twenty sessions stay one query instead of twenty-one.
 *
 * The subselect takes the newest sample by the charger's own clock, not by
 * insertion order: a charger that buffered readings offline flushes them later
 * than it measured them, so the last row written is not the last reading taken.
 */
const SESSION_COLUMNS = sql`
  select
    t.ocpp_transaction_id,
    t.charger_id,
    c.identity as charger_identity,
    t.connector_id,
    t.id_tag,
    t.meter_start,
    t.meter_stop,
    t.energy_wh,
    t.started_at,
    t.stopped_at,
    t.stop_reason,
    t.status,
    -- A different axis from t.status: whether we are still watching, and when
    -- we last were. Joined here rather than fetched per row, because the whole
    -- point of the field is to be visible in a list.
    c.connection_status as charger_connection_status,
    c.last_seen_at as charger_last_seen_at,
    (select r.energy_wh from meter_readings r
      where r.ocpp_transaction_id = t.ocpp_transaction_id
      order by r.sampled_at desc limit 1) as latest_energy_wh,
    (select r.power_w from meter_readings r
      where r.ocpp_transaction_id = t.ocpp_transaction_id
      order by r.sampled_at desc limit 1) as latest_power_w
  from transactions t
  join chargers c on c.id = t.charger_id
`

/**
 * Newest first, by the charger's event time.
 *
 * `started_at` is null on an orphaned session — we never saw it begin — so
 * those sort by when they were created instead of vanishing to the end of
 * every list. An orphan is evidence of something that happened, and a list
 * that buried it would hide exactly the sessions worth looking at.
 */
const NEWEST_FIRST = sql`order by coalesce(t.started_at, t.created_at) desc, t.ocpp_transaction_id desc`

/**
 * Every session that has not ended, announced ones included.
 *
 * Both `Starting` and `Active`, because the question this answers is "what is
 * open right now", and a charge the charger has announced but not yet proven is
 * open. Excluding it would mean a stop could not be found for a session the
 * operator can see on the charger; including it without the distinction would
 * be the original lie. The caller gets the status and can tell them apart.
 */
export const listActiveSessions = (db: Db): SessionRecord[] =>
  db
    .all<SessionRow>(
      sql`${SESSION_COLUMNS} where t.status in ('Starting', 'Active') ${NEWEST_FIRST}`
    )
    .map(toRecord)

/**
 * How much history to hand over at once.
 *
 * A cap rather than an unbounded read, and the same reasoning as the event
 * log's: an answer that silently stopped short would look complete. Asking for
 * more than the cap is refused by the route rather than quietly shrunk.
 */
export const DEFAULT_SESSION_PAGE = 50
export const MAX_SESSION_PAGE = 200

export const listSessions = (db: Db, options: { limit: number }): SessionRecord[] =>
  db
    .all<SessionRow>(sql`${SESSION_COLUMNS} ${NEWEST_FIRST} limit ${options.limit}`)
    .map(toRecord)

/**
 * One session, or nothing.
 *
 * Null rather than an empty record: a caller that cannot tell "no such
 * session" from "a session with nothing in it" will render the second when it
 * means the first, and every field of this record is legitimately nullable.
 */
export const findSession = (db: Db, ocppTransactionId: number): SessionRecord | null => {
  const row = db
    .all<SessionRow>(
      sql`${SESSION_COLUMNS} where t.ocpp_transaction_id = ${ocppTransactionId} limit 1`
    )
    .at(0)
  return row == null ? null : toRecord(row)
}
