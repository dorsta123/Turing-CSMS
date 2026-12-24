import type { ConnectorStatus } from '@turing/shared'

import type { Db } from '../db/open.js'
import { chargerRepo, connectorRepo, transactionRepo } from '../db/repo/index.js'
import type { Handler, HandlerContext } from '../ocpp/handlers.js'
import { checkSkew, readReportedTime, type SkewReporter } from './clock-skew.js'

export interface ConnectorMismatch {
  readonly chargerId: number
  readonly identity: string
  readonly expected: number
  readonly reported: number
}

/** What a charger just said about one of its connectors. */
export interface ConnectorStatusReport {
  readonly chargerId: number
  readonly identity: string
  readonly connectorNumber: number
  readonly status: ConnectorStatus
  readonly errorCode: string
}

export interface StatusOptions {
  readonly db: Db
  readonly now?: () => Date
  readonly onSkew?: SkewReporter
  /** Called when a charger reports a connector the operator never entered. */
  readonly onMismatch?: (mismatch: ConnectorMismatch) => void
  /** Called after the report is stored, with what was stored. */
  readonly onStatus?: (report: ConnectorStatusReport) => void
}

const text = (payload: Record<string, unknown>, key: string): string | undefined => {
  const value = payload[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Write down a connector status change.
 *
 * The charger's own timestamp is the event time and ours is kept beside it.
 * A charger that was offline flushes its buffer on reconnect with the original
 * timestamps, so using receipt time would misdate every event in the backlog
 * (§6.2) — and the timestamp is optional in the schema, so its absence means
 * "now", which is the one case where receipt time is the event time.
 *
 * A connector number beyond what the operator entered is still recorded. The
 * charger knows how many sockets it has and the form was a guess, so the
 * expected count is raised to match and the discrepancy is reported rather
 * than the report being dropped.
 */
export const registryStatusHandler = (options: StatusOptions): Handler => {
  const { db, now = () => new Date(), onSkew, onMismatch, onStatus } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    const received = now()
    const connectorNumber = payload.connectorId as number
    const reportedAt = readReportedTime(payload.timestamp, received)

    // No guard on whether the charger sent a timestamp: when it did not,
    // reportedAt *is* received, and our own clock cannot be skewed from
    // itself — so the comparison is already a no-op in that case.
    checkSkew(context.identity, 'StatusNotification', reportedAt, received, onSkew)

    connectorRepo.recordConnectorStatus(db, context.connection.chargerId, connectorNumber, {
      status: payload.status as ConnectorStatus,
      errorCode: payload.errorCode as string,
      info: text(payload, 'info'),
      vendorId: text(payload, 'vendorId'),
      vendorErrorCode: text(payload, 'vendorErrorCode'),
      reportedAt,
      receivedAt: received,
    })

    // §4.9's `Charging` is the charge point saying power is flowing, which is
    // exactly the evidence a merely-announced session is waiting for. Done
    // before the status is announced so anything listening already sees the
    // promoted session.
    if (payload.status === 'Charging') {
      const live = transactionRepo.findActiveOnConnector(
        db,
        context.connection.chargerId,
        connectorNumber
      )
      if (live != null) transactionRepo.confirmTransaction(db, live.ocppTransactionId)
    }

    onStatus?.({
      chargerId: context.connection.chargerId,
      identity: context.identity,
      connectorNumber,
      status: payload.status as ConnectorStatus,
      errorCode: payload.errorCode as string,
    })

    const charger = chargerRepo.findChargerById(db, context.connection.chargerId)
    if (charger != null && connectorNumber > charger.connectorCount) {
      chargerRepo.updateCharger(db, charger.id, { connectorCount: connectorNumber })
      onMismatch?.({
        chargerId: charger.id,
        identity: charger.identity,
        expected: charger.connectorCount,
        reported: connectorNumber,
      })
    }

    return {}
  }
}
