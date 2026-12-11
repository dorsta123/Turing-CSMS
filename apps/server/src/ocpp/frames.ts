import type { OcppError, OcppErrorCode } from './errors.js'

/**
 * OCPP-J wraps every message in a JSON array whose first element says what kind
 * of message it is (specification §4.2).
 *
 * The specification's table labels CALL as client-to-server and the two replies
 * as server-to-client, but that describes the basic request/response pattern
 * rather than a restriction: a CSMS sends CALLs of its own for remote commands,
 * and a charge point answers them. All three travel in both directions.
 */
export const MessageType = {
  Call: 2,
  CallResult: 3,
  CallError: 4,
} as const

/** Maximum messageId length, "to allow for UUIDs/GUIDs" (§4.1.1). */
export const MAX_ID_LENGTH = 36

export interface CallFrame {
  readonly type: typeof MessageType.Call
  readonly id: string
  readonly action: string
  readonly payload: Record<string, unknown>
}

export interface CallResultFrame {
  readonly type: typeof MessageType.CallResult
  readonly id: string
  readonly payload: Record<string, unknown>
}

export interface CallErrorFrame {
  readonly type: typeof MessageType.CallError
  readonly id: string
  readonly code: OcppErrorCode
  readonly description: string
  readonly details: Record<string, unknown>
}

export type Frame = CallFrame | CallResultFrame | CallErrorFrame

/**
 * The outcome of reading one message off the wire.
 *
 * On failure, `id` is the whole point of this type. A CALLERROR can only be
 * sent if the id of the message that caused it is known, and that id lives
 * inside the message we just failed to parse. `id: null` means there is nobody
 * to answer — log it and move on. A non-null `id` means the charger is waiting
 * and must be told no.
 */
export type DecodeResult =
  | { readonly ok: true, readonly frame: Frame }
  | { readonly ok: false, readonly id: string | null, readonly error: OcppError }

/** Build the CALLERROR that answers a given id. */
export const callErrorFor = (id: string, error: OcppError): CallErrorFrame => ({
  type: MessageType.CallError,
  id,
  code: error.code,
  description: error.message,
  details: error.details,
})
