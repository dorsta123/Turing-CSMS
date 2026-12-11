import { randomUUID } from 'node:crypto'

import { OcppError } from './errors.js'
import type { CallErrorFrame, CallResultFrame } from './frames.js'
import { validate } from './validate.js'

/** OCPP-J does not mandate a timeout; 30s is the usual CSMS default. */
export const DEFAULT_CALL_TIMEOUT_MS = 30_000

interface Waiting {
  readonly action: string
  readonly resolve: (payload: Record<string, unknown>) => void
  readonly reject: (error: OcppError) => void
  readonly timer: NodeJS.Timeout
}

export interface Opened {
  readonly id: string
  readonly answer: Promise<Record<string, unknown>>
}

/**
 * The questions we have asked and are still waiting on, keyed by messageId.
 *
 * This is the only thing connecting one of our CALLs to the answer that comes
 * back, because a WebSocket is a single pipe and messages cross in it freely.
 * Nothing in a CALLRESULT says which request it belongs to except the id.
 */
export class PendingCalls {
  private readonly waiting = new Map<string, Waiting>()

  constructor (private readonly timeoutMs: number = DEFAULT_CALL_TIMEOUT_MS) {}

  get size (): number {
    return this.waiting.size
  }

  /**
   * Reserve an id and hand back the promise its answer will settle.
   *
   * A UUID is 36 characters, exactly the specification's maximum, so these ids
   * are the longest legal ones. That is deliberate: if anything downstream
   * truncates a messageId, it fails here rather than in production.
   */
  open (action: string): Opened {
    const id = randomUUID()
    const answer = new Promise<Record<string, unknown>>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(
          new OcppError(
            'GenericError',
            `${action} was not answered within ${this.timeoutMs} ms`,
            { action, id, timeoutMs: this.timeoutMs }
          )
        )
      }, this.timeoutMs)
      // The timer must not hold the event loop open. A process with nothing
      // left to do should exit, not linger for up to 30 seconds per call.
      timer.unref()
      this.waiting.set(id, { action, resolve, reject, timer })
    })
    return { id, answer }
  }

  /**
   * Hand an incoming reply to whoever was waiting for it.
   *
   * Returns false when no request matches — a reply that arrived after its
   * timeout, or an id we never issued. Both are things a charge point can do
   * to us, so neither throws; the caller logs it and carries on.
   */
  accept (frame: CallResultFrame | CallErrorFrame): boolean {
    const found = this.waiting.get(frame.id)
    if (found == null) {
      return false
    }
    clearTimeout(found.timer)
    this.waiting.delete(frame.id)

    if ('code' in frame) {
      found.reject(new OcppError(frame.code, frame.description, frame.details))
      return true
    }

    // The charger's answer is checked against the action's own response schema.
    // A reply we cannot trust is worse than no reply, because the caller would
    // act on it.
    try {
      validate(found.action, 'conf', frame.payload)
    } catch (cause) {
      found.reject(
        cause instanceof OcppError
          ? cause
          : new OcppError('ProtocolError', `invalid ${found.action} reply`, {})
      )
      return true
    }
    found.resolve(frame.payload)
    return true
  }

  /** Fail everything still waiting, for instance when a charger disconnects. */
  cancelAll (reason: string): void {
    for (const [id, { action, reject, timer }] of this.waiting) {
      clearTimeout(timer)
      reject(new OcppError('GenericError', reason, { action, id }))
    }
    this.waiting.clear()
  }
}
