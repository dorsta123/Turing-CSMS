import type { Db } from '../db/open.js'
import { transactionRepo } from '../db/repo/index.js'

/**
 * How long a charge point gets to prove a charge it announced.
 *
 * Five minutes, which is deliberately generous. A genuine charge proves itself
 * within one MeterValues interval — 60s on the stations we test against, and
 * `MeterValueSampleInterval` is configurable upwards — or within a second or
 * two via a `Charging` StatusNotification. The cost of waiting too long is a
 * session that reads as unconfirmed for a few minutes; the cost of sweeping too
 * eagerly is calling a charge that really is running a phantom, which is the
 * same class of lie this whole split exists to stop telling.
 */
export const PROOF_GRACE_MS = 5 * 60 * 1000

export interface UnprovenOptions {
  readonly db: Db
  /** Called once per session just given up on. */
  readonly onAbandoned?: (ocppTransactionId: number) => void
}

/**
 * Abandon every announced charge that has gone unproven for too long.
 *
 * There is no frame in OCPP 1.6 for "the charge I announced did not happen", so
 * the absence of any evidence has to be read as the answer. One pass, like the
 * silence watchdog, rather than a timer per transaction.
 */
export const sweepForUnproven = (options: UnprovenOptions, at: Date): number[] => {
  const { db, onAbandoned } = options
  const abandoned: number[] = []

  for (const id of transactionRepo.listUnprovenBefore(
    db,
    new Date(at.getTime() - PROOF_GRACE_MS)
  )) {
    transactionRepo.abandonTransaction(db, id)
    abandoned.push(id)
    onAbandoned?.(id)
  }

  return abandoned
}
