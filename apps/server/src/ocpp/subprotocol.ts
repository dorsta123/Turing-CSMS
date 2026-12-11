import type { IncomingMessage } from 'node:http'

/**
 * The subprotocol a charge point offers in Sec-WebSocket-Protocol, and which we
 * must name back in the response. OCPP-J §3.1.2: a charge point that does not
 * see its protocol echoed is entitled to treat the connection as unusable, and
 * most of them hang up. Staying silent here looks like a formality and is not.
 */
export const OCPP16_SUBPROTOCOL = 'ocpp1.6'

const offered = (request: IncomingMessage): string[] =>
  (request.headers['sec-websocket-protocol'] ?? '')
    .split(',')
    .map(value => value.trim())
    .filter(value => value.length !== 0)

/**
 * Why this request's subprotocol offer is unacceptable, or null if it is fine.
 *
 * Checked before the handshake so the charger gets an HTTP 400 and a reason.
 * Letting `handleProtocols` reject instead would abort the handshake with no
 * explanation at all.
 */
export const subprotocolRefusal = (request: IncomingMessage): string | null => {
  const protocols = offered(request)
  if (protocols.includes(OCPP16_SUBPROTOCOL)) {
    return null
  }
  return protocols.length === 0
    ? 'no Sec-WebSocket-Protocol offered'
    : `none of the offered subprotocols is supported: ${protocols.join(', ')}`
}
