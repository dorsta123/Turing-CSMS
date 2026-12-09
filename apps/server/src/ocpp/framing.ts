import { OcppError, type OcppErrorCode } from './errors.js'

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

const failure = (
  id: string | null,
  code: OcppErrorCode,
  message: string,
  details: Record<string, unknown> = {}
): DecodeResult => ({ ok: false, id, error: new OcppError(code, message, details) })

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/**
 * A payload may be written as `{}` or as `null` — §4.2.1 says both notations
 * mean "no payload" and recommends `{}`. Chargers in the field send both.
 *
 * Normalising here is the only liberty framing takes with a message's contents,
 * and it is taken so that the schema gate downstream never has to know about
 * the alternative notation. Every OCPP schema is `type: "object"`, so an
 * un-normalised `null` would be rejected as a type violation for a payload the
 * specification explicitly permits.
 */
const normalisePayload = (value: unknown): Record<string, unknown> | undefined => {
  if (value === null) return {}
  if (isPlainObject(value)) return value
  return undefined
}

/**
 * Pull the id out of a parsed frame without trusting anything else about it.
 *
 * Deliberately does not enforce MAX_ID_LENGTH. An over-long id is itself an
 * error worth reporting (§4.2.3 lists "unique identifier too long" as a
 * CALLERROR case), and the charger can only match that CALLERROR to its request
 * if we echo the id it actually used. Truncating it would make the reply
 * unmatchable, which is worse than being one field out of spec.
 */
const salvageId = (frame: readonly unknown[]): string | null => {
  const candidate = frame[1]
  return typeof candidate === 'string' && candidate.length > 0 ? candidate : null
}

/**
 * Read one message off the wire.
 *
 * Never throws: every failure comes back as `ok: false` so the caller is forced
 * to decide whether a CALLERROR can be sent. Looks only at the envelope — the
 * payload's contents are the schema gate's business.
 */
export const decode = (raw: string): DecodeResult => {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw) as unknown
  } catch (cause) {
    return failure(null, 'ProtocolError', 'message is not valid JSON', {
      reason: cause instanceof Error ? cause.message : String(cause),
    })
  }

  if (!Array.isArray(parsed)) {
    return failure(null, 'ProtocolError', 'message is not a JSON array', {
      received: typeof parsed,
    })
  }

  const frame: readonly unknown[] = parsed
  const id = salvageId(frame)

  if (id == null) {
    return failure(null, 'ProtocolError', 'message has no usable messageId', {
      received: frame[1] === undefined ? 'absent' : typeof frame[1],
    })
  }

  if (id.length > MAX_ID_LENGTH) {
    return failure(id, 'ProtocolError', `messageId exceeds ${MAX_ID_LENGTH} characters`, {
      length: id.length,
    })
  }

  switch (frame[0]) {
    case MessageType.Call:
      return decodeCall(frame, id)
    case MessageType.CallResult:
      return decodeCallResult(frame, id)
    case MessageType.CallError:
      return decodeCallError(frame, id)
    default:
      return failure(id, 'ProtocolError', 'unknown message type', {
        received: frame[0],
        expected: [MessageType.Call, MessageType.CallResult, MessageType.CallError],
      })
  }
}

const decodeCall = (frame: readonly unknown[], id: string): DecodeResult => {
  if (frame.length !== 4) {
    return failure(id, 'ProtocolError', `CALL must have 4 elements, got ${frame.length}`)
  }
  const action = frame[2]
  if (typeof action !== 'string' || action.length === 0) {
    return failure(id, 'ProtocolError', 'CALL action must be a non-empty string', {
      received: typeof action,
    })
  }
  const payload = normalisePayload(frame[3])
  if (payload === undefined) {
    return failure(id, 'ProtocolError', 'CALL payload must be an object or null', {
      received: Array.isArray(frame[3]) ? 'array' : typeof frame[3],
    })
  }
  return { ok: true, frame: { type: MessageType.Call, id, action, payload } }
}

const decodeCallResult = (frame: readonly unknown[], id: string): DecodeResult => {
  if (frame.length !== 3) {
    return failure(id, 'ProtocolError', `CALLRESULT must have 3 elements, got ${frame.length}`)
  }
  const payload = normalisePayload(frame[2])
  if (payload === undefined) {
    return failure(id, 'ProtocolError', 'CALLRESULT payload must be an object or null', {
      received: Array.isArray(frame[2]) ? 'array' : typeof frame[2],
    })
  }
  return { ok: true, frame: { type: MessageType.CallResult, id, payload } }
}

const decodeCallError = (frame: readonly unknown[], id: string): DecodeResult => {
  if (frame.length !== 5) {
    return failure(id, 'ProtocolError', `CALLERROR must have 5 elements, got ${frame.length}`)
  }
  const [, , code, description, details] = frame
  if (typeof code !== 'string' || code.length === 0) {
    return failure(id, 'ProtocolError', 'CALLERROR errorCode must be a non-empty string', {
      received: typeof code,
    })
  }
  if (typeof description !== 'string') {
    return failure(id, 'ProtocolError', 'CALLERROR errorDescription must be a string', {
      received: typeof description,
    })
  }
  const normalised = normalisePayload(details)
  if (normalised === undefined) {
    return failure(id, 'ProtocolError', 'CALLERROR errorDetails must be an object or null', {
      received: Array.isArray(details) ? 'array' : typeof details,
    })
  }
  // errorCode is not narrowed to OcppErrorCode. A charger may send a code we do
  // not know, and losing the frame over that would be worse than reporting it.
  return {
    ok: true,
    frame: {
      type: MessageType.CallError,
      id,
      code: code as OcppErrorCode,
      description,
      details: normalised,
    },
  }
}

/**
 * Serialise a frame for sending.
 *
 * Throws `InternalError` rather than returning a result: a frame we built
 * ourselves being malformed is our bug, not the charger's, and `InternalError`
 * is what we would have to report if it happened mid-exchange.
 *
 * Does not enforce MAX_ID_LENGTH, for the reason given on `salvageId` — a
 * CALLERROR has to echo the id it is answering even when that id is the thing
 * that was wrong. Generating valid ids is 0.6's job.
 */
export const encode = (frame: Frame): string => {
  if (typeof frame.id !== 'string' || frame.id.length === 0) {
    throw new OcppError('InternalError', 'cannot encode a frame without a messageId', {
      type: frame.type,
    })
  }
  switch (frame.type) {
    case MessageType.Call:
      if (frame.action.length === 0) {
        throw new OcppError('InternalError', 'cannot encode a CALL without an action', {
          id: frame.id,
        })
      }
      return JSON.stringify([MessageType.Call, frame.id, frame.action, frame.payload])
    case MessageType.CallResult:
      return JSON.stringify([MessageType.CallResult, frame.id, frame.payload])
    case MessageType.CallError:
      return JSON.stringify([
        MessageType.CallError,
        frame.id,
        frame.code,
        frame.description,
        frame.details,
      ])
  }
}

/** Build the CALLERROR that answers a given id. */
export const callErrorFor = (id: string, error: OcppError): CallErrorFrame => ({
  type: MessageType.CallError,
  id,
  code: error.code,
  description: error.message,
  details: error.details,
})
