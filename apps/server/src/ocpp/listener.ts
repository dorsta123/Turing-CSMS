import { createServer, type IncomingMessage, type Server } from 'node:http'
import type { Duplex } from 'node:stream'

import { WebSocketServer, type WebSocket } from 'ws'

/**
 * The subprotocol a charge point offers in Sec-WebSocket-Protocol, and which we
 * must name back in the response. OCPP-J §3.1.2: a charge point that does not
 * see its protocol echoed is entitled to treat the connection as unusable, and
 * most of them hang up. Staying silent here looks like a formality and is not.
 */
export const OCPP16_SUBPROTOCOL = 'ocpp1.6'

export const DEFAULT_PORT = 9000
export const DEFAULT_BASE_PATH = '/ocpp16'

/**
 * Our own cap, not the specification's — OCPP-J does not bound the identity.
 * Long enough for any real charge box id, short enough that a hostile client
 * cannot make us key a map by a megabyte of path.
 */
export const MAX_IDENTITY_LENGTH = 128

export type PathParse =
  | { readonly ok: true, readonly identity: string, readonly extra: readonly string[] }
  | { readonly ok: false, readonly reason: string }

const splitSegments = (path: string): string[] =>
  path.split('/').filter(segment => segment.length !== 0)

/**
 * Pull the charge point's identity out of the request path.
 *
 * Kept as a pure function so the rules can be tested without opening a socket;
 * the listener below is a thin wrapper over it.
 *
 * A charge point does not announce its name in a message — it puts it in the
 * URL it connects to (OCPP-J §3.1.1), as the last path segment, percent-encoded:
 *
 *     ws://host:9000/ocpp16/CS-KEBA-0001
 *
 * Segments between the base path and the identity are allowed and ignored. Real
 * deployments put a tenant or account id there, so
 * `/OCPP16/5be7fb271014d90008992f06/CS-KEBA-0001` has to work; the middle
 * segment comes back in `extra` for logging and is otherwise none of our
 * business.
 *
 * The base path is matched case-insensitively. The specification says nothing
 * about case, and chargers in the field use both `/ocpp16` and `/OCPP16`.
 */
export const parseConnectionPath = (
  url: string | undefined,
  basePath: string = DEFAULT_BASE_PATH
): PathParse => {
  if (url == null || url.length === 0) {
    return { ok: false, reason: 'request has no path' }
  }

  // Node gives origin-form for a normal request, so the target starts with a
  // single '/'. Anything else is refused explicitly rather than handed to the
  // URL parser, which would read a leading '//' as an authority: '//ocpp16/x'
  // parses with host 'ocpp16' and path '/x', and the base-path check below
  // would then be comparing against the wrong thing entirely.
  if (!url.startsWith('/') || url.startsWith('//')) {
    return { ok: false, reason: 'request path is not an origin-form path' }
  }

  let pathname: string
  try {
    // A relative request-target needs a base to parse against. The host is
    // discarded; only the path matters, and this drops any query or fragment.
    pathname = new URL(url, 'ws://listener.invalid').pathname
  } catch {
    return { ok: false, reason: 'request path is not a valid URL' }
  }

  const expected = splitSegments(basePath)
  const actual = splitSegments(pathname)

  if (actual.length < expected.length) {
    return { ok: false, reason: `path does not start with ${basePath}` }
  }
  for (const [index, segment] of expected.entries()) {
    if (actual[index]?.toLowerCase() !== segment.toLowerCase()) {
      return { ok: false, reason: `path does not start with ${basePath}` }
    }
  }

  const rest = actual.slice(expected.length)
  const raw = rest.at(-1)
  if (raw == null) {
    return { ok: false, reason: 'path carries no charge point identity' }
  }

  let identity: string
  try {
    identity = decodeURIComponent(raw)
  } catch {
    return { ok: false, reason: 'charge point identity is not valid percent-encoding' }
  }

  if (identity.length === 0) {
    return { ok: false, reason: 'charge point identity is empty' }
  }
  if (identity.length > MAX_IDENTITY_LENGTH) {
    return {
      ok: false,
      reason: `charge point identity exceeds ${MAX_IDENTITY_LENGTH} characters`,
    }
  }
  // A decoded identity containing a separator came in as %2F or %5C. It would
  // be ambiguous with a real path and is the shape path-traversal takes, so it
  // is refused rather than normalised.
  if (identity.includes('/') || identity.includes('\\')) {
    return { ok: false, reason: 'charge point identity contains a path separator' }
  }
  // eslint-disable-next-line no-control-regex -- control characters in an identity are never legitimate
  if (/[\u0000-\u001F\u007F]/.test(identity)) {
    return { ok: false, reason: 'charge point identity contains control characters' }
  }

  return { ok: true, identity, extra: rest.slice(0, -1) }
}

export interface Connection {
  readonly identity: string
  readonly socket: WebSocket
  readonly remoteAddress: string | undefined
  readonly connectedAt: Date
  /** Path segments between the base path and the identity. Informational. */
  readonly extra: readonly string[]
}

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

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  404: 'Not Found',
}

const refuse = (socket: Duplex, status: number, message: string): void => {
  const body = `${message}\n`
  socket.write(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Error'}\r\n` +
      'Connection: close\r\n' +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      '\r\n' +
      body
  )
  socket.destroy()
}

const offeredSubprotocols = (request: IncomingMessage): string[] =>
  (request.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(value => value.length !== 0)

/**
 * Listen for charge points.
 *
 * Accepts connections, works out who called, and keeps a list of who is on the
 * line. It deliberately does not read any messages — a charger can connect and
 * speak, and nothing happens with what it says until 0.4 attaches to
 * `connection.socket`. Splitting the two means a later failure is clearly
 * either the connection or the conversation, never both at once.
 *
 * Connection state lives in memory and dies with the process.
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

  const connections = new Map<string, Connection>()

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

    const offered = offeredSubprotocols(request)
    if (!offered.includes(OCPP16_SUBPROTOCOL)) {
      const reason =
        offered.length === 0
          ? 'no Sec-WebSocket-Protocol offered'
          : `none of the offered subprotocols is supported: ${offered.join(', ')}`
      onReject?.(reason, request.url)
      refuse(socket, 400, reason)
      return
    }

    wss.handleUpgrade(request, socket, head, ws => {
      const { identity, extra } = parsed
      const connection: Connection = {
        identity,
        socket: ws,
        remoteAddress: request.socket.remoteAddress,
        connectedAt: new Date(),
        extra,
      }

      // A charger that reconnects before we noticed the old socket died would
      // otherwise leave two entries under one identity, and the stale one would
      // win lookups. The newest connection is the real one.
      const previous = connections.get(identity)
      if (previous != null && previous.socket !== ws) {
        previous.socket.close(1012, 'superseded by a new connection')
      }
      connections.set(identity, connection)

      ws.on('close', (code: number, reason: Buffer) => {
        // Only forget this socket. A newer one may already hold the identity.
        if (connections.get(identity)?.socket === ws) {
          connections.delete(identity)
        }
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
    connections: () => [...connections.values()],
    get: (identity: string) => connections.get(identity),
    close: async () => {
      for (const { socket } of connections.values()) {
        socket.close(1001, 'server shutting down')
      }
      connections.clear()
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
