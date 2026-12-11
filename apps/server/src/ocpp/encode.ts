import { OcppError } from './errors.js'
import { type Frame, MessageType } from './frames.js'

/**
 * Serialise a frame for sending.
 *
 * Throws `InternalError` rather than returning a result: a frame we built
 * ourselves being malformed is our bug, not the charger's, and `InternalError`
 * is what we would have to report if it happened mid-exchange.
 *
 * Does not enforce MAX_ID_LENGTH, for the reason given on `salvageId` in
 * decode.ts — a CALLERROR has to echo the id it is answering even when that id
 * is the thing that was wrong. Generating valid ids is 0.6's job.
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
