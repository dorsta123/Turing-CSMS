import type { OcppMessageEvent } from '@turing/shared'

import type { WireLogEntry, WireLogger } from '../ocpp/wire-log.js'
import type { EventBus } from './bus.js'

/**
 * The most a single charger may contribute per second.
 *
 * Onboarding sends a dozen calls in under a second, and each is two frames
 * plus an outcome entry. A charger stuck in a reconnect loop produces far
 * more. Without a ceiling, one misbehaving charger would fill every open
 * browser's log with its own noise and crowd out the rest of the fleet.
 */
export const FRAMES_PER_SECOND = 20

/** Raw text past this is truncated: a log line, not a payload store. */
export const MAX_RAW_CHARS = 4_096

export interface FrameEventOptions {
  readonly bus: EventBus
  readonly now?: () => Date
  readonly framesPerSecond?: number
  /** Called when frames were suppressed, so the server's own log can say so. */
  readonly onThrottled?: (identity: string, suppressed: number) => void
}

const toEvent = (entry: WireLogEntry): OcppMessageEvent => ({
  type: 'ocpp.message',
  at: entry.at.toISOString(),
  identity: entry.identity,
  direction: entry.direction,
  raw: entry.raw.length > MAX_RAW_CHARS ? `${entry.raw.slice(0, MAX_RAW_CHARS)}…` : entry.raw,
  messageId: entry.messageId,
  action: entry.action,
  outcome: entry.outcome,
  durationMs: entry.durationMs,
  reason: entry.reason,
})

/**
 * Publish every frame as an event, within a per-charger rate limit.
 *
 * A fixed window rather than a token bucket: the point is a ceiling on how
 * much one charger can push into a browser, and a window of one second is
 * simple enough that a reader can tell what the ceiling is. The window resets
 * whole rather than refilling, so a burst at a window boundary can briefly
 * double the rate — acceptable, because the limit exists to stop a flood, not
 * to pace a stream precisely.
 *
 * Suppressed frames are still logged by whatever logger this wraps. Only the
 * browser's view is rate-limited; the server's own record stays complete,
 * because that record is the evidence when a charger and a CSMS disagree.
 */
export const publishFrames = (
  options: FrameEventOptions,
  log: WireLogger
): WireLogger => {
  const { bus, now = () => new Date(), framesPerSecond = FRAMES_PER_SECOND, onThrottled } = options
  const windows = new Map<string, { startedAt: number, sent: number, suppressed: number }>()

  return entry => {
    log(entry)

    const at = now().getTime()
    const window = windows.get(entry.identity)
    if (window == null || at - window.startedAt >= 1_000) {
      if (window != null && window.suppressed > 0) {
        onThrottled?.(entry.identity, window.suppressed)
      }
      windows.set(entry.identity, { startedAt: at, sent: 1, suppressed: 0 })
      bus.publish(toEvent(entry))
      return
    }

    if (window.sent >= framesPerSecond) {
      window.suppressed += 1
      return
    }
    window.sent += 1
    bus.publish(toEvent(entry))
  }
}
