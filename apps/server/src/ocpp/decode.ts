import {
  decodeCallBody,
  decodeCallErrorBody,
  decodeCallResultBody,
  failure,
} from './decode-bodies.js'
import { type DecodeResult, MAX_ID_LENGTH, MessageType } from './frames.js'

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
      return decodeCallBody(frame, id)
    case MessageType.CallResult:
      return decodeCallResultBody(frame, id)
    case MessageType.CallError:
      return decodeCallErrorBody(frame, id)
    default:
      return failure(id, 'ProtocolError', 'unknown message type', {
        received: frame[0],
        expected: [MessageType.Call, MessageType.CallResult, MessageType.CallError],
      })
  }
}
