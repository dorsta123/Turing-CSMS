import { OcppError } from './errors.js'
import {
  type CallErrorFrame,
  type CallFrame,
  type CallResultFrame,
  type Frame,
  MessageType,
  callErrorFor,
} from './frames.js'
import type { HandlerContext, HandlerTable } from './handlers.js'
import { hasSchema } from './schema-registry.js'
import { validate } from './validate.js'

/** What to send back. `null` means say nothing, which is not the same as failing. */
export type Reply = CallResultFrame | CallErrorFrame | null

const asOcppError = (cause: unknown): OcppError => {
  if (cause instanceof OcppError) {
    return cause
  }
  // A handler that threw something unexpected is our bug. The charger is told
  // InternalError and nothing about our internals; the cause goes to the log.
  return new OcppError('InternalError', 'handler failed', {
    cause: cause instanceof Error ? cause.message : String(cause),
  })
}

/**
 * Answer one CALL.
 *
 * The order of the checks is the point. An action we have no schema for is
 * `NotImplemented` — Table 7's "Action is not known by receiver". An action we
 * do have a schema for but no handler is `NotSupported` — "recognized but not
 * supported". Collapsing both into one code would lose a distinction a charge
 * point vendor actually uses when diagnosing an integration.
 */
const answerCall = async (
  frame: CallFrame,
  handlers: HandlerTable,
  context: HandlerContext
): Promise<CallResultFrame | CallErrorFrame> => {
  if (!hasSchema(frame.action, 'req')) {
    return callErrorFor(
      frame.id,
      new OcppError('NotImplemented', `unknown action '${frame.action}'`, {
        action: frame.action,
      })
    )
  }

  try {
    validate(frame.action, 'req', frame.payload)
  } catch (cause) {
    return callErrorFor(frame.id, asOcppError(cause))
  }

  const handler = handlers.get(frame.action)
  if (handler == null) {
    return callErrorFor(
      frame.id,
      new OcppError('NotSupported', `no handler for '${frame.action}'`, {
        action: frame.action,
      })
    )
  }

  let payload: Record<string, unknown>
  try {
    payload = await handler(frame.payload, context)
  } catch (cause) {
    return callErrorFor(frame.id, asOcppError(cause))
  }

  // A reply that fails its own schema is our defect, not the charger's. Sending
  // it would make us the broken party in someone else's integration, so it is
  // refused here and reported as InternalError.
  try {
    validate(frame.action, 'conf', payload)
  } catch (cause) {
    return callErrorFor(
      frame.id,
      new OcppError('InternalError', `our ${frame.action} reply is not valid`, {
        action: frame.action,
        cause: cause instanceof Error ? cause.message : String(cause),
      })
    )
  }

  return { type: MessageType.CallResult, id: frame.id, payload }
}

/**
 * Decide what, if anything, goes back for one decoded frame.
 *
 * Only questions get answers. A CALLRESULT or CALLERROR is a charge point
 * answering something *we* asked, and replying to a reply would bounce between
 * the two of us forever — so those return `null`. Matching them to the request
 * they belong to is 0.6's job; until then they are logged and dropped.
 */
export const dispatchFrame = async (
  frame: Frame,
  handlers: HandlerTable,
  context: HandlerContext
): Promise<Reply> =>
  frame.type === MessageType.Call ? answerCall(frame, handlers, context) : null
