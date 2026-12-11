import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'
import type { Connection } from '../ocpp/connections.js'
import type { WireLogger } from '../ocpp/wire-log.js'

export interface PresenceOptions {
  readonly db: Db
  readonly now?: () => Date
}

/**
 * Whether a charger has a socket open.
 *
 * This is the simple half of connection status: a charger we are talking to is
 * Online, and one whose socket has closed is Offline. The hard half — a
 * charger that is gone but has not said so — is the heartbeat watchdog, which
 * works from last_seen_at rather than from events.
 */
export const presence = (options: PresenceOptions) => {
  const { db, now = () => new Date() } = options

  return {
    onConnect: (connection: Connection): void => {
      // 0 is what an unconfigured listener reports, meaning no row backs this
      // session. Unobservable, because an autoincrement id is never 0 and the
      // UPDATE would match nothing — it saves a pointless write per
      // connection and says plainly that 0 is not an id.
      if (connection.chargerId === 0) return
      chargerRepo.updateCharger(db, connection.chargerId, {
        connectionStatus: 'Online',
        lastSeenAt: now().toISOString(),
      })
    },

    onDisconnect: (connection: Connection): void => {
      if (connection.chargerId === 0) return
      // last_seen_at is deliberately not touched: it records when we last
      // *heard* from the charger, and a disconnection is not a message.
      chargerRepo.updateCharger(db, connection.chargerId, { connectionStatus: 'Offline' })
    },
  }
}

/**
 * Wrap a wire logger so that every inbound frame touches last_seen_at.
 *
 * §4 says every inbound frame, not only heartbeats, and the wire log is the
 * one place every inbound frame already passes through — so this needs no
 * change to the session machinery. It is built per connection because the
 * charger row is known there and the log entry carries only an identity.
 *
 * Outcome-only entries, which have no raw text, are skipped: the frame they
 * refer to has already counted.
 */
export const touchOnEveryFrame = (
  options: PresenceOptions & { readonly chargerId: number, readonly log: WireLogger }
): WireLogger => {
  const { db, chargerId, log, now = () => new Date() } = options

  return entry => {
    if (chargerId !== 0 && entry.direction === 'in' && entry.raw.length > 0) {
      chargerRepo.touchCharger(db, chargerId, now())
    }
    log(entry)
  }
}
