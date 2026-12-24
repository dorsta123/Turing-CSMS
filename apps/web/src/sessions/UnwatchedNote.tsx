import type { SessionRecord } from './records.js'

import { exactTime } from '../ui/time.js'

/**
 * Whether a session is still being witnessed, said beside its status.
 *
 * The status and this are different axes. A charge continues while its charger
 * is offline — §6.2 has the charge point buffering its readings and the
 * StopTransaction, flushing them on reconnect — so `Active` on an `Offline`
 * charger is not a contradiction. It is simply unwitnessed, and the difference
 * between "charging" and "charging, last confirmed at 19:25" is the difference
 * between a useful report and a confident wrong one.
 *
 * Shown only for a session that has not ended. A finished session is a
 * historical record, and whether its charger is reachable now says nothing
 * about it.
 */
const UNFINISHED = ['Starting', 'Active']

export const UnwatchedNote = ({ session }: { session: SessionRecord }) => {
  if (!UNFINISHED.includes(session.status)) return null
  if (session.chargerConnectionStatus === 'Online') return null

  return (
    <span className="mt-1 block text-xs text-amber-700">
      {session.chargerLastSeenAt == null
        ? 'charger not seen at all'
        : `charger last heard from ${exactTime(session.chargerLastSeenAt)}`}
    </span>
  )
}
