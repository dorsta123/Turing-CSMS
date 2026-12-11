import { WebSocket } from 'ws'

import type { Connection } from './connections.js'
import { encode } from './encode.js'
import { OcppError } from './errors.js'
import { MessageType } from './frames.js'
import type { PendingCalls } from './pending-calls.js'
import { validate } from './validate.js'
import { noLogging, type WireLogger } from './wire-log.js'

/** Ask a charge point something and wait for its answer. */
export type Caller = (
  action: string,
  payload?: Record<string, unknown>
) => Promise<Record<string, unknown>>

/**
 * Build the function that sends CALLs to one charge point.
 *
 * Everything that can be wrong with a request is caught before it goes out,
 * because a malformed CALL from a CSMS is our defect and the charger would be
 * right to refuse it. The request is validated against the action's own schema
 * first, for the same reason a handler's reply is — and validate() is also
 * what refuses an action OCPP 1.6 does not define, with NotImplemented.
 */
export const createCaller = (
  connection: Connection,
  pending: PendingCalls,
  log: WireLogger = noLogging
): Caller => {
  const { identity, socket } = connection

  return async (action, payload = {}) => {
    validate(action, 'req', payload)

    if (socket.readyState !== WebSocket.OPEN) {
      throw new OcppError('GenericError', `${identity} is not connected`, { action, identity })
    }

    // The id is reserved before the frame is sent, so an answer that arrives
    // immediately still finds something waiting for it.
    const { id, answer } = pending.open(action)
    const raw = encode({ type: MessageType.Call, id, action, payload })

    socket.send(raw)
    log({
      at: new Date(),
      identity,
      direction: 'out',
      raw,
      messageId: id,
      messageType: MessageType.Call,
      action,
    })

    return answer
  }
}
