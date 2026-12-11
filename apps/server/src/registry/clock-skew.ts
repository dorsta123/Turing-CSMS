/** Beyond this, a charger's clock is wrong enough to distort billing. */
export const SKEW_THRESHOLD_MS = 300_000

export interface Skew {
  readonly identity: string
  readonly action: string
  /** Positive when the charger is ahead of us. */
  readonly skewMs: number
  readonly reported: Date
  readonly received: Date
}

export type SkewReporter = (skew: Skew) => void

/**
 * Compare a charger's own timestamp with ours and report a large difference.
 *
 * Worth surfacing rather than silently correcting: the charger's timestamp is
 * the event time and stays the event time (§6.2), so a wrong clock makes
 * idle-time billing wrong in a way no later calculation can undo. Our
 * BootNotification and Heartbeat answers carry currentTime, which is how the
 * charger is meant to fix itself — so persistent skew means it is ignoring
 * them, and that is a finding about the charger.
 */
export const checkSkew = (
  identity: string,
  action: string,
  reported: Date,
  received: Date,
  report: SkewReporter | undefined
): void => {
  if (report == null) {
    return
  }
  const skewMs = reported.getTime() - received.getTime()
  if (Math.abs(skewMs) < SKEW_THRESHOLD_MS) {
    return
  }
  report({ identity, action, skewMs, reported, received })
}

/**
 * Read a timestamp a charger sent us.
 *
 * The payload has already passed the date-time format check, so this is about
 * values that are well-formed and still unusable — a charger that has never
 * had its clock set reports 1970, and some report a date far in the future.
 * Those are not event times, so we fall back to our own receipt time rather
 * than store a timestamp we know to be fiction.
 */
export const EARLIEST_PLAUSIBLE = Date.UTC(2010, 0, 1)

export const readReportedTime = (value: unknown, received: Date): Date => {
  if (typeof value !== 'string') {
    // Narrowing, and unobservable: the schema only ever gives us a string or
    // nothing, and Date.parse of anything else is NaN, which lands on the
    // same fallback one line down. A mutation test cannot catch its removal.
    return received
  }
  const parsed = Date.parse(value)
  if (Number.isNaN(parsed) || parsed < EARLIEST_PLAUSIBLE) {
    return received
  }
  // More than a day ahead is a broken clock rather than a buffered event.
  if (parsed > received.getTime() + 86_400_000) {
    return received
  }
  return new Date(parsed)
}
