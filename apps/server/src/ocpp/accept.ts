import type { IncomingMessage } from 'node:http'
import type { Duplex } from 'node:stream'

import type { WebSocketServer } from 'ws'

import { type Connection, ConnectionRegistry } from './connections.js'
import type { AcceptedUpgrade } from './upgrade.js'

export interface AcceptOptions {
  readonly wss: WebSocketServer
  readonly registry: ConnectionRegistry
  readonly onConnect?: (connection: Connection) => void
  readonly onDisconnect?: (connection: Connection, code: number, reason: string) => void
}

/**
 * Complete the handshake and put the charger on the register.
 *
 * Separate from the decision that preceded it, so that "may this charger
 * connect" and "what happens once it has" are never tangled: everything here
 * runs only for a charger that has already been allowed in.
 */
export const acceptUpgrade = (
  request: IncomingMessage,
  socket: Duplex,
  head: Buffer,
  accepted: AcceptedUpgrade,
  options: AcceptOptions
): void => {
  const { wss, registry, onConnect, onDisconnect } = options

  wss.handleUpgrade(request, socket, head, ws => {
    const connection: Connection = {
      identity: accepted.identity,
      chargerId: accepted.chargerId,
      socket: ws,
      remoteAddress: request.socket.remoteAddress,
      connectedAt: new Date(),
      extra: accepted.extra,
    }
    registry.add(connection)

    ws.on('close', (code: number, reason: Buffer) => {
      registry.remove(connection)
      onDisconnect?.(connection, code, reason.toString())
    })

    // Without a listener an error on the socket becomes an unhandled 'error'
    // event and takes the process down. Close handling above does the cleanup.
    ws.on('error', () => undefined)

    onConnect?.(connection)
  })
}
