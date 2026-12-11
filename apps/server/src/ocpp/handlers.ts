import type { Connection } from './connections.js'

/** What a handler is told about the message it is answering. */
export interface HandlerContext {
  readonly identity: string
  readonly connection: Connection
  readonly receivedAt: Date
}

/**
 * Deal with one CALL and return the payload of its CALLRESULT.
 *
 * The payload is validated against the action's own response schema before it
 * goes out, so a handler cannot put a malformed reply on the wire.
 *
 * Throwing is a legitimate way to refuse: an OcppError is sent as-is, so a
 * handler can answer `SecurityError` or `OccurrenceConstraintViolation` when
 * that is the honest answer. Any other throw becomes `InternalError`, because
 * an unexpected crash is our problem and the charger only needs to know that.
 */
export type Handler = (
  payload: Record<string, unknown>,
  context: HandlerContext
) => Record<string, unknown> | Promise<Record<string, unknown>>

/**
 * Which actions we actually act on, keyed by action name.
 *
 * Empty in 0.4. An action with a schema but no entry here is answered
 * `NotSupported` — we recognise it, we just do not do it yet. The three real
 * handlers arrive in 0.5.
 */
export type HandlerTable = ReadonlyMap<string, Handler>

export const noHandlers: HandlerTable = new Map()
