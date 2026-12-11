import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Duplex } from 'node:stream'

import { WebSocketServer } from 'ws'

import { DEFAULT_BASE_PATH, parseConnectionPath } from './connection-path.js'
import { type Connection, ConnectionRegistry } from './connections.js'
import { refuse } from './http-refusal.js'
import { OCPP16_SUBPROTOCOL, subprotocolRefusal } from './subprotocol.js'

export { OCPP16_SUBPROTOCOL }

export const DEFAULT_PORT = 9000

export interface ListenerOptions {
  /** 0 picks a free port, which is what the tests use. */
  readonly port?: number
  readonly host?: string
  readonly basePath?: string
  readonly onConnect?: (connection: Connection) => void
  readonly onDisconnect?: (connection: Connection, code: number, reason: string) => void
  /** Called when a connection is refused before the handshake completes. */
  readonly onReject?: (reason: string, url: string | undefined) => void
}

export interface Listener {
  /** The port actually bound, which matters when port 0 was requested. */
  readonly port: number
  readonly connections: () => readonly Connection[]
  readonly get: (identity: string) => Connection | undefined
  readonly close: () => Promise<void>
}

/**
 * Listen for charge points.
 *
 * Accepts connections, works out who called, and keeps a list of who is on the
 * line. It deliberately does not read any messages — a charger can connect and
 * speak, and nothing happens with what it says until 0.4 attaches to
 * `connection.socket`. Splitting the two means a later failure is clearly
 * either the connection or the conversation, never both at once.
 */
export const startListener = async (options: ListenerOptions = {}): Promise<Listener> => {
  const {
    port = DEFAULT_PORT,
    host = '0.0.0.0',
    basePath = DEFAULT_BASE_PATH,
    onConnect,
    onDisconnect,
    onReject,
  } = options

  const registry = new ConnectionRegistry()

  // noServer: we own the upgrade, because the path and the subprotocol have to
  // be judged before a handshake is allowed to complete.
  //
  // handleProtocols is what puts the protocol in the response. handleUpgrade
  // takes no protocol argument, so selection has to happen here. The upgrade
  // handler below has already refused anything that does not offer ocpp1.6,
  // which is why this can be a straight lookup — it exists to echo, not to
  // decide. Returning false would abort the handshake with no explanation.
  const wss = new WebSocketServer({
    noServer: true,
    handleProtocols: protocols =>
      protocols.has(OCPP16_SUBPROTOCOL) ? OCPP16_SUBPROTOCOL : false,
  })

  const server: Server = createServer((_request, response) => {
    // Plain HTTP is not what this port is for.
    response.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' })
    response.end('This endpoint speaks OCPP over WebSocket only\n')
  })

  server.on('upgrade', (request: IncomingMessage, socket: Duplex, head: Buffer) => {
    const parsed = parseConnectionPath(request.url, basePath)
    if (!parsed.ok) {
      onReject?.(parsed.reason, request.url)
      refuse(socket, 404, parsed.reason)
      return
    }

    const unacceptable = subprotocolRefusal(request)
    if (unacceptable != null) {
      onReject?.(unacceptable, request.url)
      refuse(socket, 400, unacceptable)
      return
    }

    wss.handleUpgrade(request, socket, head, ws => {
      const connection: Connection = {
        identity: parsed.identity,
        socket: ws,
        remoteAddress: request.socket.remoteAddress,
        connectedAt: new Date(),
        extra: parsed.extra,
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
  })

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject)
    server.listen(port, host, () => {
      server.removeListener('error', reject)
      resolve()
    })
  })

  const address = server.address()
  const boundPort = typeof address === 'object' && address !== null ? address.port : port

  return {
    port: boundPort,
    connections: () => registry.all(),
    get: (identity: string) => registry.get(identity),
    close: async () => {
      registry.closeAll()
      await new Promise<void>(resolve => {
        wss.close(() => {
          server.close(() => {
            resolve()
          })
        })
      })
    },
  }
}
