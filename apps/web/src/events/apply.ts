import type { QueryClient } from '@tanstack/react-query'
import type { CsmsEvent } from '@turing/shared'

import { noteConnectorChange, putCharger } from '../query/cache.js'

/**
 * Fold one live event into the query cache.
 *
 * Only two of the seven event types change anything cached, and that is not an
 * oversight:
 *
 * - `charger.connected` and `charger.disconnected` are followed by a
 *   `charger.updated` carrying the row, so acting on them as well would write
 *   the same change twice from less information.
 * - `command.resolved` concerns a command history no query holds yet.
 * - `ocpp.message` and `stream.lagged` are for the live log, which reads the
 *   stream directly rather than through the cache — a cache entry per frame
 *   would be a memory leak with a nicer name.
 *
 * Pure in the sense that matters for testing: it takes the client, touches
 * nothing else, and a test can assert on the cache afterwards without a DOM.
 */
export const applyEvent = (client: QueryClient, event: CsmsEvent): void => {
  switch (event.type) {
    case 'charger.updated':
      putCharger(client, event.charger)
      return
    case 'connector.status_changed':
      noteConnectorChange(client, event.identity)
      return
    default:
      // Deliberately nothing. Listed exhaustively above rather than caught by
      // a type that would let a new event slip through unnoticed.
      return
  }
}
