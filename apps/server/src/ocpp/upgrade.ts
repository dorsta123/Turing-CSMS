import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

import type { Authorizer } from '../auth/authorizer.js'
import { parseConnectionPath } from './connection-path.js'
import { refuse } from './http-refusal.js'
import { subprotocolRefusal } from './subprotocol.js'

export interface UpgradeContext {
  readonly basePath: string
  readonly authorize: Authorizer
  readonly onReject?: (reason: string, url: string | undefined) => void
}

export interface AcceptedUpgrade {
  readonly identity: string
  readonly extra: readonly string[]
  /** The row the credentials matched. 0 when no authorizer is configured. */
  readonly chargerId: number
}

export interface HangupWatch {
  /** True once the charger's end has gone away, however it went. */
  readonly hungUp: () => boolean
  readonly stop: () => void
}

/**
 * Notice a charger that hangs up while we are still deciding about it.
 *
 * Checking `socket.destroyed` afterwards does not work, and neither does
 * waiting for 'close'. A charger that disconnects mid-decision sends a FIN,
 * and an upgraded socket detached from the HTTP parser answers that with
 * 'end' alone: measured, it stays `writable: true` and `destroyed: false`, so
 * every obvious check reads healthy and the handshake completes onto a socket
 * that will never carry a frame.
 *
 * `readableEnded` catches that case on its own, with no listener needed. The
 * two listeners are for the rest: a reset leaves `readableEnded` false, and
 * subscribing to 'error' at all is also what stops a reset arriving
 * mid-decision from reaching the process as an unhandled event.
 */
export const watchForHangup = (socket: Duplex): HangupWatch => {
  let gone = false
  const mark = (): void => {
    gone = true
  }
  const events = ['close', 'error'] as const
  for (const event of events) {
    socket.once(event, mark)
  }
  return {
    hungUp: () => gone || socket.readableEnded || socket.destroyed,
    stop: () => {
      for (const event of events) {
        socket.off(event, mark)
      }
    },
  }
}

/**
 * Decide whether to complete a handshake, and turn the socket away if not.
 *
 * The three questions, in this order and for a reason: the path says who is
 * calling, so it has to be read before anyone can be authenticated; the
 * subprotocol is free to check and a charger that cannot speak OCPP 1.6 has no
 * business reaching the database; and only then is the password checked, which
 * is the one step that costs real CPU.
 *
 * Returns null when the socket has already been refused and written to.
 */
export const decideUpgrade = async (
  request: IncomingMessage,
  socket: Duplex,
  context: UpgradeContext
): Promise<AcceptedUpgrade | null> => {
  const { basePath, authorize, onReject } = context

  const turnAway = (status: 400 | 401 | 404 | 500, reason: string): null => {
    onReject?.(reason, request.url)
    refuse(socket, status, reason)
    return null
  }

  const parsed = parseConnectionPath(request.url, basePath)
  if (!parsed.ok) {
    return turnAway(404, parsed.reason)
  }

  const unacceptable = subprotocolRefusal(request)
  if (unacceptable != null) {
    return turnAway(400, unacceptable)
  }

  let decision
  try {
    decision = await authorize({
      identity: parsed.identity,
      authorization: request.headers.authorization,
    })
  } catch (cause) {
    // Our defect, not the charger's, so it is a 500 rather than a 401 — and it
    // is caught at all because one bad database row must not take the listener
    // down for every other charger on the server.
    return turnAway(
      500,
      `authorization failed: ${cause instanceof Error ? cause.message : String(cause)}`
    )
  }

  if (!decision.ok) {
    return turnAway(decision.status, decision.reason)
  }

  return { identity: parsed.identity, extra: parsed.extra, chargerId: decision.chargerId }
}
