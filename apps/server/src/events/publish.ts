import type { ChargerRecord, ConnectorStatus } from '@turing/shared'

import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'
import type { EventBus } from './bus.js'

/** One of our own calls to a charger, as it ended. */
export interface ResolvedCommand {
  readonly commandId: number
  readonly chargerId: number
  readonly action: string
  readonly status: 'Accepted' | 'Rejected' | 'TimedOut' | 'Error'
  readonly durationMs: number
}

export interface PublisherOptions {
  readonly bus: EventBus
  readonly db: Db
  readonly now?: () => Date
}

/**
 * Turn things that happened into events a browser can use.
 *
 * Every charger change is published as the whole record, which means re-reading
 * the row. That is one indexed lookup by primary key against a local file, and
 * it buys correctness: the alternative is each caller assembling a partial
 * record from what it happens to know, and a screen then merging fragments that
 * may already be stale.
 *
 * A charger id with no row is not an error and publishes nothing. A charger
 * deleted a moment after it changed is a real sequence, and a stream that threw
 * on it would take down the caller — a boot handler, or the watchdog.
 */
export const createPublisher = (options: PublisherOptions) => {
  const { bus, db, now = () => new Date() } = options

  const at = (): string => now().toISOString()

  const record = (chargerId: number): ChargerRecord | undefined => {
    const row = chargerRepo.findChargerById(db, chargerId)
    return row == null ? undefined : chargerRepo.toRecord(row)
  }

  const chargerUpdated = (chargerId: number): void => {
    const charger = record(chargerId)
    if (charger == null) return
    bus.publish({ type: 'charger.updated', at: at(), charger })
  }

  return {
    chargerUpdated,

    /** The record is already in hand: no re-read, and no lookup to miss. */
    chargerUpdatedFrom: (charger: ChargerRecord): void => {
      bus.publish({ type: 'charger.updated', at: at(), charger })
    },

    chargerConnected: (chargerId: number, identity: string): void => {
      bus.publish({ type: 'charger.connected', at: at(), chargerId, identity })
      // Both, deliberately: the first is what a log line reports, the second
      // is what a table row renders from.
      chargerUpdated(chargerId)
    },

    chargerDisconnected: (
      chargerId: number,
      identity: string,
      because: 'socket' | 'silence'
    ): void => {
      bus.publish({ type: 'charger.disconnected', at: at(), chargerId, identity, because })
      chargerUpdated(chargerId)
    },

    connectorStatusChanged: (report: {
      readonly chargerId: number
      readonly identity: string
      readonly connectorNumber: number
      readonly status: ConnectorStatus
      readonly errorCode: string
    }): void => {
      bus.publish({
        type: 'connector.status_changed',
        at: at(),
        chargerId: report.chargerId,
        identity: report.identity,
        connectorNumber: report.connectorNumber,
        status: report.status,
        errorCode: report.errorCode,
      })
    },

    commandResolved: (command: ResolvedCommand): void => {
      bus.publish({ type: 'command.resolved', at: at(), ...command })
    },
  }
}

export type Publisher = ReturnType<typeof createPublisher>
