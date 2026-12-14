/**
 * How long a charger may be silent before we stop believing it is there.
 *
 * A TCP connection can stay open long after the charger behind it has gone:
 * the charger loses power, its modem drops the radio link, or a NAT in the
 * middle forgets the mapping. None of those produce a FIN, so the socket sits
 * open and `presence` never hears a thing. Silence is the only evidence left.
 */

/**
 * One missed heartbeat is not evidence of anything.
 *
 * Chargers send a little late, frames are lost, and a sweep can land just
 * before one arrives. Two missed intervals is the first point at which silence
 * is better explained by the charger being gone than by ordinary jitter.
 */
export const MISSED_HEARTBEATS = 2

/**
 * Added on top, so that a charger configured to heartbeat every 10 seconds is
 * not declared dead 20 seconds into a slow mobile connection. It matters most
 * at short intervals, where the multiplier alone leaves no room at all.
 */
export const OFFLINE_GRACE_S = 60

/** What a charger said about itself, as much of it as this rule reads. */
export interface Silenceable {
  readonly lastSeenAt: string | null
  readonly heartbeatIntervalS: number
}

/** How long this charger may stay quiet, in milliseconds. */
export const silenceLimitMs = (heartbeatIntervalS: number): number =>
  (heartbeatIntervalS * MISSED_HEARTBEATS + OFFLINE_GRACE_S) * 1000

/**
 * Whether a charger has been quiet long enough to be presumed gone.
 *
 * The limit is per charger rather than one number for the fleet, because the
 * interval is per charger: at 10 seconds a minute of silence is five missed
 * heartbeats, and at an hour it is nothing at all.
 *
 * A charger with no `lastSeenAt` at all counts as quiet. That should not
 * happen — presence writes it on connect — but if it ever does, the row claims
 * to be online with nothing whatsoever to support it, and leaving it there
 * would make it permanently immune to the watchdog.
 */
export const hasGoneQuiet = (charger: Silenceable, at: Date): boolean => {
  if (charger.lastSeenAt == null) {
    return true
  }
  const lastSeen = Date.parse(charger.lastSeenAt)
  if (Number.isNaN(lastSeen)) {
    return true
  }
  return at.getTime() - lastSeen > silenceLimitMs(charger.heartbeatIntervalS)
}
