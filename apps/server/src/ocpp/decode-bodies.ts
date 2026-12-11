import { OcppError, type OcppErrorCode } from './errors.js'
import { type DecodeResult, MessageType } from './frames.js'

export const failure = (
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

const describeReceived = (value: unknown): string =>
  Array.isArray(value) ? 'array' : typeof value

/** Decode the elements of a CALL once its type and id are known. */
export const decodeCallBody = (frame: readonly unknown[], id: string): DecodeResult => {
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
      received: describeReceived(frame[3]),
    })
  }
  return { ok: true, frame: { type: MessageType.Call, id, action, payload } }
}

export const decodeCallResultBody = (frame: readonly unknown[], id: string): DecodeResult => {
  if (frame.length !== 3) {
    return failure(id, 'ProtocolError', `CALLRESULT must have 3 elements, got ${frame.length}`)
  }
  const payload = normalisePayload(frame[2])
  if (payload === undefined) {
    return failure(id, 'ProtocolError', 'CALLRESULT payload must be an object or null', {
      received: describeReceived(frame[2]),
    })
  }
  return { ok: true, frame: { type: MessageType.CallResult, id, payload } }
}

export const decodeCallErrorBody = (frame: readonly unknown[], id: string): DecodeResult => {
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
      received: describeReceived(details),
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
