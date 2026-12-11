import type { Handler } from './handlers.js'

export interface HeartbeatOptions {
  /** Overridable so tests can assert on an exact timestamp. */
  readonly now?: () => Date
}

/**
 * Answer a Heartbeat with the current time, which is all the schema allows.
 *
 * A heartbeat does two jobs at once. It tells us the charger is still there,
 * and it re-synchronises the charger's clock from our reply — so this is a
 * clock correction as much as a liveness check, and the timestamp has to be
 * real for the same reason it does in BootNotification.
 *
 * Noticing that heartbeats have *stopped* is the watchdog, which needs stored
 * state and belongs to Phase 1. Receiving one is already in the wire log.
 */
export const heartbeatHandler = (options: HeartbeatOptions = {}): Handler => {
  const { now = () => new Date() } = options
  return () => ({ currentTime: now().toISOString() })
}
