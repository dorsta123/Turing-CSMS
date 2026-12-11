/** What happened to one inbound message. */
export type Outcome =
  /** A CALL was answered with a CALLRESULT. */
  | 'answered'
  /** A CALL was answered with a CALLERROR. */
  | 'refused'
  /** A reply that settled one of our own CALLs. Nothing is sent back. */
  | 'matched'
  /** A reply with no request waiting for it: late, or an id we never issued. */
  | 'ignored'
  /** Unreadable, with no messageId to answer. Nothing could be sent back. */
  | 'dropped'

export interface WireLogEntry {
  readonly at: Date
  readonly identity: string
  readonly direction: 'in' | 'out'
  /** Exactly what crossed the wire, before or after our own parsing. */
  readonly raw: string
  readonly messageId?: string
  readonly action?: string
  readonly messageType?: number
  readonly outcome?: Outcome
  /** Inbound to outbound, in milliseconds. Present on the outbound entry. */
  readonly durationMs?: number
  /** Why a message was refused or dropped. */
  readonly reason?: string
}

export type WireLogger = (entry: WireLogEntry) => void

/**
 * Both directions get logged, and not as decoration.
 *
 * When a charge point and a CSMS disagree about what happened, the wire log is
 * the only evidence. It records the raw text rather than a re-serialisation of
 * our own parse, so a message we misread is still recoverable from the log.
 */
export const noLogging: WireLogger = () => undefined
