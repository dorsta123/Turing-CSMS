import type { Duplex } from 'node:stream'

const STATUS_TEXT: Record<number, string> = {
  400: 'Bad Request',
  404: 'Not Found',
}

/**
 * Turn a connection away before the WebSocket handshake completes.
 *
 * Once `server.on('upgrade')` has the raw socket there is no `http.ServerResponse`
 * to write through, so the status line and headers go out by hand. The charger
 * sees a normal HTTP error and a reason, rather than a socket that simply dies.
 */
export const refuse = (socket: Duplex, status: number, message: string): void => {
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
