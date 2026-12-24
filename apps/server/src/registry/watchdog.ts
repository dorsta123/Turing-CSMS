import type { ChargerRecord } from '@turing/shared'

import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'
import { hasGoneQuiet } from './silence.js'
import { sweepForUnproven } from './unproven.js'

/** How often the fleet is swept. */
export const SWEEP_EVERY_MS = 15_000

export interface WatchdogOptions {
  readonly db: Db
  readonly now?: () => Date
  readonly sweepEveryMs?: number
  /** Called once per charger that has just been presumed gone. */
  readonly onWentOffline?: (charger: ChargerRecord) => void
  /** Called once per announced charge just given up on. */
  readonly onAbandoned?: (ocppTransactionId: number) => void
}

export interface Watchdog {
  /** Run one sweep now. Returns the chargers it marked Offline. */
  readonly sweep: () => ChargerRecord[]
  readonly stop: () => void
}

/**
 * Mark every charger that has stopped talking to us as Offline.
 *
 * One pass over the chargers we believe are online, not a timer per charger.
 * A timer per charger would mean a thousand timers for a thousand chargers,
 * each rescheduled on every heartbeat — far more bookkeeping than simply
 * asking, every so often, which rows have gone quiet. The cost of a sweep is
 * one SELECT plus an UPDATE per charger that actually changed, which is
 * usually none.
 */
export const sweepForSilence = (
  options: Pick<WatchdogOptions, 'db' | 'onWentOffline'>,
  at: Date
): ChargerRecord[] => {
  const { db, onWentOffline } = options
  const gone: ChargerRecord[] = []

  for (const charger of chargerRepo.listOnline(db)) {
    if (!hasGoneQuiet(charger, at)) continue
    // lastSeenAt is deliberately left as it was: it is when we last heard from
    // the charger, and deciding it is gone is not hearing from it.
    chargerRepo.updateCharger(db, charger.id, { connectionStatus: 'Offline' })
    gone.push({ ...charger, connectionStatus: 'Offline' })
    onWentOffline?.(charger)
  }

  return gone
}

/**
 * Start sweeping, and clear out what the last run believed.
 *
 * No socket survives a restart, so a row still claiming Online was written by
 * a process that no longer exists. That is cleared here rather than left for
 * the first sweep, because the first sweep is up to a full interval away and
 * would in any case spare a charger whose heartbeat interval has not yet
 * elapsed — a charger that has been gone since before the restart would show
 * as online for an hour.
 */
export const startWatchdog = (options: WatchdogOptions): Watchdog => {
  const { now = () => new Date(), sweepEveryMs = SWEEP_EVERY_MS } = options

  chargerRepo.markAllOffline(options.db)

  const sweep = (): ChargerRecord[] => {
    const at = now()
    // Both sweeps read silence as an answer, so they share one interval. The
    // unproven pass runs first: a charge given up on should not also be
    // reported as belonging to a charger we are about to call Offline.
    sweepForUnproven({ db: options.db, onAbandoned: options.onAbandoned }, at)
    return sweepForSilence(options, at)
  }
  const timer = setInterval(sweep, sweepEveryMs)
  // Nothing should be kept alive merely by the watchdog: the listening socket
  // is what holds the process open, and when that closes this should not be
  // the reason the process lingers.
  timer.unref?.()

  return {
    sweep,
    stop: () => {
      clearInterval(timer)
    },
  }
}
