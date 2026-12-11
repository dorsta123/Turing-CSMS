import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Duplex } from 'node:stream'

import { WebSocketServer } from 'ws'

import { allowAll, type Authorizer } from '../auth/authorizer.js'
import { acceptUpgrade } from './accept.js'
import { DEFAULT_BASE_PATH } from './connection-path.js'
import { type Connection, ConnectionRegistry } from './connections.js'
import { OCPP16_SUBPROTOCOL } from './subprotocol.js'
import { decideUpgrade, watchForHangup } from './upgrade.js'

export { OCPP16_SUBPROTOCOL }

export const DEFAULT_PORT = 9000

export interface ListenerOptions {
  /** 0 picks a free port, which is what the tests use. */
  readonly port?: number
  readonly host?: string
  readonly basePath?: string
  /**
   * Who may open a session. Defaults to letting everyone in, which is what a
   * listener nobody has configured does — see allowAll.
   */
  readonly authorize?: Authorizer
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
    authorize = allowAll,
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
    // Authorizing means reading a database, so the decision is awaited and
    // this handler cannot stay synchronous. Nothing is written to the socket
    // in the meantime: a charger refused here has had no handshake at all.
    const watch = watchForHangup(socket)
    void (async () => {
      const accepted = await decideUpgrade(request, socket, { basePath, authorize, onReject })
      watch.stop()
      if (accepted == null) {
        return
      }
      if (watch.hungUp()) {
        // The charger gave up while we were checking its password. Handing a
        // dead socket to handleUpgrade leaves a Connection nobody can use.
        //
        // It has to be destroyed, not merely dropped: a half-open socket that
        // sent FIN is still writable and undestroyed, so the HTTP server goes
        // on counting it and close() waits for it forever.
        onReject?.('charger disconnected before the handshake completed', request.url)
        socket.destroy()
        return
      }
      acceptUpgrade(request, socket, head, accepted, { wss, registry, onConnect, onDisconnect })
    })().catch((cause: unknown) => {
      watch.stop()
      // decideUpgrade catches the authorizer's own failures, so landing here
      // is a defect in this file. Destroy the socket rather than leave it open
      // and never let it become an unhandled rejection.
      onReject?.(
        `upgrade threw: ${cause instanceof Error ? cause.message : String(cause)}`,
        request.url
      )
      socket.destroy()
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
