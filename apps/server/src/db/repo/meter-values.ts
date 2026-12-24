import type { MeterReadingRecord } from '@turing/shared'
import { inArray, sql } from 'drizzle-orm'

import type { Db } from '../open.js'
import { meterValues, transactions } from '../schema/index.js'
import type {
  MeterValuesPort,
  SampledReading,
} from '../../ocpp/handler-meter-values.js'
import * as chargerRepo from './chargers.js'
import { utcNow } from './time.js'

/**
 * Which of these transaction ids we actually have rows for.
 *
 * Asked before inserting because the readings' foreign key is enforced, and a
 * charger can legitimately report against a transaction we never issued — it
 * buffered the readings while offline, or we restarted and lost the start.
 * Letting SQLite refuse the batch would discard real measurements over a
 * bookkeeping gap.
 */
const knownTransactions = (db: Db, ids: readonly number[]): Set<number> => {
  if (ids.length === 0) {
    return new Set()
  }
  const rows = db
    .select({ id: transactions.ocppTransactionId })
    .from(transactions)
    .where(inArray(transactions.ocppTransactionId, [...ids]))
    .all()
  return new Set(rows.map(row => row.id))
}

/**
 * Write a batch of readings.
 *
 * A reading whose transaction we do not know is stored with a null reference
 * rather than dropped or refused: the measurement happened, and we can say so
 * without being able to say which session it belonged to. This mirrors how an
 * orphaned StopTransaction is recorded.
 */
export const insertReadings = (
  db: Db,
  chargerId: number,
  readings: readonly SampledReading[]
): void => {
  if (readings.length === 0) {
    return
  }

  const referenced = readings
    .map(reading => reading.ocppTransactionId)
    .filter((id): id is number => id != null)
  const known = knownTransactions(db, referenced)

  db.insert(meterValues)
    .values(
      readings.map(reading => ({
        ocppTransactionId:
          reading.ocppTransactionId != null && known.has(reading.ocppTransactionId)
            ? reading.ocppTransactionId
            : null,
        chargerId,
        connectorId: reading.connectorId,
        sampledAt: utcNow(reading.sampledAt),
        receivedAt: utcNow(reading.receivedAt),
        measurand: reading.measurand,
        phase: reading.phase,
        unit: reading.unit,
        context: reading.context,
        location: reading.location,
        value: reading.value,
      }))
    )
    .run()
}

/**
 * One session's readings, oldest first, through the `meter_readings` view.
 *
 * Raw SQL because the view is hand-written in the migration — drizzle-kit does
 * not generate views, so there is no schema object to select from. The view
 * does the pivot, so a chart is one query rather than a self-join per
 * measurand.
 */
export const listReadings = (db: Db, ocppTransactionId: number): MeterReadingRecord[] =>
  db
    .all<{ sampled_at: string; energy_wh: number | null; power_w: number | null }>(
      sql`select sampled_at, energy_wh, power_w
          from meter_readings
          where ocpp_transaction_id = ${ocppTransactionId}
          order by sampled_at`
    )
    .map(row => ({
      sampledAt: row.sampled_at,
      energyWh: row.energy_wh,
      powerW: row.power_w,
    }))

/**
 * The database-backed implementation of what the MeterValues handler needs.
 *
 * Readings arrive identified by the OCPP identity the frame came in on, which
 * is what the handler knows; rows are keyed by charger id, which is what the
 * database knows. Resolving that here keeps the handler free of the database
 * and the database free of the wire.
 *
 * A charger we hold no row for cannot have its readings stored at all, and
 * cannot in practice reach a handler either — the socket is authenticated
 * against a charger before any frame is dispatched. Dropping rather than
 * throwing keeps a hypothetical from turning into a refused frame.
 */
export const readingsPort = (db: Db): MeterValuesPort => ({
  recordReadings: readings => {
    const byIdentity = new Map<string, SampledReading[]>()
    for (const reading of readings) {
      const group = byIdentity.get(reading.identity)
      if (group == null) {
        byIdentity.set(reading.identity, [reading])
      } else {
        group.push(reading)
      }
    }

    for (const [identity, group] of byIdentity) {
      const charger = chargerRepo.findChargerByIdentity(db, identity)
      if (charger == null) {
        continue
      }
      insertReadings(db, charger.id, group)
    }
  },
})
