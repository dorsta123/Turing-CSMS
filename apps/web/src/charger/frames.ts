import type { CsmsEvent } from '@turing/shared'

/**
 * How many frames the log keeps.
 *
 * A busy charger sends a frame every few seconds and an operator leaves this
 * screen open for hours, so the log has to forget: the alternative is a tab
 * whose memory grows until it is killed. Two hundred is more than fits on a
 * screen and enough to scroll back through a whole onboarding run.
 */
export const LOG_CAPACITY = 200

export type FrameEvent = Extract<CsmsEvent, { type: 'ocpp.message' }>

/** One line in the log: a frame, or an admission that frames were lost. */
export type LogEntry =
  | { readonly kind: 'frame', readonly id: number, readonly event: FrameEvent }
  | { readonly kind: 'gap', readonly id: number, readonly at: string, readonly dropped: number }

export interface FrameLog {
  readonly entries: readonly LogEntry[]
  readonly nextId: number
}

export const emptyLog = (): FrameLog => ({ entries: [], nextId: 1 })

/**
 * Add what an event says to the log, newest first.
 *
 * Only this charger's frames, and only frames: everything else on the stream
 * belongs to the rest of the screen. A `stream.lagged` is kept though it names
 * no charger, because a gap in the stream is a gap in this log too, and a log
 * that silently skips lines is worse than one that admits it skipped them.
 *
 * Newest first because that is where an operator looks: a log that appended
 * would need scrolling to its end after every frame.
 */
export const appendEvent = (log: FrameLog, identity: string, event: CsmsEvent): FrameLog => {
  const entry = ((): LogEntry | undefined => {
    if (event.type === 'ocpp.message' && event.identity === identity) {
      return { kind: 'frame', id: log.nextId, event }
    }
    if (event.type === 'stream.lagged') {
      return { kind: 'gap', id: log.nextId, at: event.at, dropped: event.dropped }
    }
    return undefined
  })()

  if (entry == null) return log

  return {
    entries: [entry, ...log.entries].slice(0, LOG_CAPACITY),
    nextId: log.nextId + 1,
  }
}

/**
 * Pretty-print a frame's raw JSON, if it is JSON.
 *
 * The server truncates anything past 4 KiB with an ellipsis, so a long frame
 * arrives as invalid JSON by design. It is shown as it came rather than
 * swallowed — a truncated frame is still most of a frame.
 */
export const formatRaw = (raw: string): string => {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}
