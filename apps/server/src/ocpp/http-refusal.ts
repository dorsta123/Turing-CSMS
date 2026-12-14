import type { Duplex } from 'node:stream'

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  404: 'Not Found',
  500: 'Internal Server Error',
}

/**
 * A 401 without WWW-Authenticate is not a 401 (RFC 7235 §3.1): a client is
 * entitled to treat it as a dead end rather than as a request for credentials.
 * Chargers differ on whether they retry without it, so it is always sent.
 */
const CHALLENGE = 'WWW-Authenticate: Basic realm="OCPP", charset="UTF-8"\r\n'

/**
 * Turn a connection away before the WebSocket handshake completes.
 *
 * Once `server.on('upgrade')` has the raw socket there is no `http.ServerResponse`
 * to write through, so the status line and headers go out by hand. The charger
 * sees a normal HTTP error and a reason, rather than a socket that simply dies.
 */
export const refuse = (socket: Duplex, status: number, message: string): void => {
  if (socket.destroyed || !socket.writable) {
    // Nobody is left to read the reason. Currently unobservable and so
    // uncatchable by a mutation test: every caller refuses from inside
    // decideUpgrade, where an error on the socket is already being listened
    // for, so removing this guard merely wastes a write. It stays because a
    // future caller outside that window would see the error reach the process.
    return
  }
  const body = `${message}\n`
  socket.write(
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? 'Error'}\r\n` +
      (status === 401 ? CHALLENGE : '') +
      'Connection: close\r\n' +
      'Content-Type: text/plain; charset=utf-8\r\n' +
      `Content-Length: ${Buffer.byteLength(body)}\r\n` +
      '\r\n' +
      body
  )
  socket.destroy()
}
