import type { Handler } from './handlers.js'

/** How often a charge point should send a Heartbeat, in seconds. */
export const DEFAULT_HEARTBEAT_INTERVAL = 300

export interface BootOptions {
  readonly heartbeatIntervalSeconds?: number
  /** Overridable so tests can assert on an exact timestamp. */
  readonly now?: () => Date
}

/**
 * Answer a charge point's BootNotification.
 *
 * Phase 0 accepts everyone. There is no charger registry yet, so there is
 * nothing to check an identity against — `Pending` and the approval flow are
 * Phase 1, and pretending to make a decision here would be theatre.
 *
 * Three fields, all required by the schema:
 *
 * - `status`, which is `Accepted` until there is a registry to say otherwise
 * - `currentTime`, which the charger uses to set its own clock. Chargers often
 *   boot with no sensible time of their own, and every timestamp they send
 *   afterwards derives from this one, so it has to be the real time and not a
 *   placeholder.
 * - `interval`, the heartbeat period it should adopt
 *
 * The vendor and model the charger reports are not stored. Nothing persists in
 * Phase 0; they are already in the wire log, which is the only record there is.
 */
export const bootNotificationHandler = (options: BootOptions = {}): Handler => {
  const {
    heartbeatIntervalSeconds = DEFAULT_HEARTBEAT_INTERVAL,
    now = () => new Date(),
  } = options

  return () => ({
    status: 'Accepted',
    currentTime: now().toISOString(),
    interval: heartbeatIntervalSeconds,
  })
}
