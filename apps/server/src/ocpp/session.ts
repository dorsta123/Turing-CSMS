import { type RawData, WebSocket } from 'ws'

import type { Connection } from './connections.js'
import { decode } from './decode.js'
import { dispatchFrame, type Reply } from './dispatch.js'
import { encode } from './encode.js'
import { callErrorFor, type Frame, MessageType } from './frames.js'
import { type HandlerTable, noHandlers } from './handlers.js'
import type { PendingCalls } from './pending-calls.js'
import { type Outcome, noLogging, type WireLogger } from './wire-log.js'

export interface SessionOptions {
  readonly handlers?: HandlerTable
  readonly log?: WireLogger
  /** Where replies to our own CALLs are matched. Without it they are ignored. */
  readonly pending?: PendingCalls
  /** Called once a CALL has been answered, with the action and the outcome. */
  readonly onAnswered?: (action: string, outcome: Outcome) => void
}

const describeFrame = (frame: Frame): { messageType: number, action?: string } =>
  frame.type === MessageType.Call
    ? { messageType: frame.type, action: frame.action }
    : { messageType: frame.type }

const outcomeOf = (reply: Reply): Outcome => {
  if (reply == null) return 'ignored'
  return reply.type === MessageType.CallError ? 'refused' : 'answered'
}

/**
 * Read messages from one charge point and always answer it.
 *
 * The rule this exists to enforce: a charge point that asks a question and
 * hears nothing does not error — it waits, times out, retries, and eventually
 * decides the server is broken. So every readable CALL leaves here with either
 * a CALLRESULT or a CALLERROR, whatever went wrong on the way.
 *
 * The only message that gets no answer is one so malformed that it carried no
 * messageId, because there is nothing to address a CALLERROR to.
 */
export const attachSession = (connection: Connection, options: SessionOptions = {}): void => {
  const { handlers = noHandlers, log = noLogging, pending, onAnswered } = options
  const { identity, socket } = connection

  /** Record the fate of a message we are not replying to. */
  const settle = (outcome: Outcome, messageId?: string, reason?: string): void => {
    log({ at: new Date(), identity, direction: 'in', raw: '', messageId, outcome, reason })
  }

  const send = (frame: Frame, receivedAt: Date, outcome: Outcome): void => {
    let raw: string
    try {
      raw = encode(frame)
    } catch (cause) {
      // encode only refuses frames we built wrong, so this is our defect. It is
      // logged rather than thrown: throwing would take the process down over
      // one bad reply, and with it every other charger on this server.
      settle('dropped', frame.id, cause instanceof Error ? cause.message : String(cause))
      return
    }
    if (socket.readyState !== WebSocket.OPEN) {
      settle('dropped', frame.id, 'socket closed before the reply could be sent')
      return
    }
    socket.send(raw)
    log({
      at: new Date(),
      identity,
      direction: 'out',
      raw,
      messageId: frame.id,
      ...describeFrame(frame),
      outcome,
      durationMs: Date.now() - receivedAt.getTime(),
    })
  }

  const handle = async (raw: string): Promise<void> => {
    const receivedAt = new Date()
    const result = decode(raw)

    // Logged before anything is decided, so a message that later hangs a
    // handler is still in the record.
    log({
      at: receivedAt,
      identity,
      direction: 'in',
      raw,
      ...(result.ok
        ? { messageId: result.frame.id, ...describeFrame(result.frame) }
        : { messageId: result.id ?? undefined, reason: result.error.message }),
    })

    if (!result.ok) {
      if (result.id == null) {
        settle('dropped', undefined, result.error.message)
        return
      }
      send(callErrorFor(result.id, result.error), receivedAt, 'refused')
      return
    }

    if (result.frame.type !== MessageType.Call) {
      // A reply to something we asked. It is never answered — see dispatch.ts —
      // but it does have to reach whoever is waiting on it.
      const matched = pending?.accept(result.frame) ?? false
      settle(
        matched ? 'matched' : 'ignored',
        result.frame.id,
        matched ? undefined : 'no request was waiting for this reply'
      )
      return
    }

    const reply = await dispatchFrame(result.frame, handlers, {
      identity,
      connection,
      receivedAt,
    })
    if (reply == null) {
      settle('ignored', result.frame.id)
      return
    }
    const outcome = outcomeOf(reply)
    send(reply, receivedAt, outcome)
    onAnswered?.(result.frame.action, outcome)
  }

  socket.on('message', (data: RawData) => {
    // OCPP-J specifies text frames. Some chargers send binary-framed UTF-8
    // JSON anyway, and refusing that would be pedantry at the cost of working,
    // so both are read the same way.
    const raw = data.toString()
    void handle(raw).catch((cause: unknown) => {
      // handle() turns every expected failure into a reply, so landing here is
      // a defect in this file. It must not become an unhandled rejection.
      settle('dropped', undefined, `dispatch threw: ${
        cause instanceof Error ? cause.message : String(cause)
      }`)
    })
  })
}
