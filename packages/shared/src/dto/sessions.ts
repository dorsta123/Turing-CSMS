import type { MeterReadingRecord } from '../domain/records.js'
import type { ConnectionStatus, TransactionStatus } from '../domain/statuses.js'

/**
 * A charging session as an operator — or an agent — sees it.
 *
 * Every number here can be null, and each null means something different from
 * zero. `meterStop` and `energyWh` are absent on a session still running and on
 * an orphaned one we only learned the end of; `connectorId` is absent when the
 * charger never told us which socket it was. A zero in any of these would read
 * as a measurement rather than as the gap it is.
 *
 * `chargerIdentity` is carried alongside `chargerId` because every reader of
 * this record wants the name: a screen shows `CS-1`, not row 4, and an agent
 * asked about a charger was asked about it by identity.
 */
export interface SessionRecord {
  /** The integer the charger itself quotes, and our primary key. */
  readonly ocppTransactionId: number
  readonly chargerId: number
  readonly chargerIdentity: string
  readonly connectorId: number | null
  readonly idTag: string | null
  readonly meterStart: number | null
  readonly meterStop: number | null
  readonly energyWh: number | null
  /** The charger's own clock: when charging began and ended. */
  readonly startedAt: string | null
  readonly stoppedAt: string | null
  readonly stopReason: string | null
  readonly status: TransactionStatus
  /**
   * The most recent meter sample, so a list can show what a session is doing
   * without a second request per row. Null when the charger has sent none —
   * which is normal for a session that has only just begun.
   */
  readonly latestEnergyWh: number | null
  readonly latestPowerW: number | null
  /**
   * Whether we are still in contact with the charger this session is on, and
   * when we last heard from it.
   *
   * A separate axis from `status`, and deliberately so. A charge continues
   * while its charger is offline — §6.2 has the charge point buffering readings
   * and the StopTransaction, then flushing them on reconnect — so an `Active`
   * session on an `Offline` charger is not a contradiction. What it is, is
   * unwitnessed: the status says what we last knew, these say how long ago we
   * knew it. Without them "charging now" is a claim nothing supports.
   */
  readonly chargerConnectionStatus: ConnectionStatus
  readonly chargerLastSeenAt: string | null
}

export interface SessionListResponse {
  readonly sessions: readonly SessionRecord[]
}

/**
 * One session and the samples behind it.
 *
 * The readings travel with the session rather than behind a second endpoint:
 * the only reason to open one session is to see how it went, and a chart that
 * needs two round trips shows an empty axis first.
 */
export interface SessionDetailResponse {
  readonly session: SessionRecord
  readonly readings: readonly MeterReadingRecord[]
}
