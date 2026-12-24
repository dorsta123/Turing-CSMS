import { useState } from 'react'

import { OrphanNote } from '../sessions/OrphanNote.js'
import { PendingApprovals } from '../sessions/PendingApprovals.js'
import { SessionTable } from '../sessions/SessionTable.js'
import { StartCharge } from '../sessions/StartCharge.js'
import { type QueuedStop, StopChargeButton } from '../sessions/StopChargeButton.js'
import { useSessions } from '../query/sessions.js'
import { card, pageTitle, subtle } from '../ui/styles.js'

/**
 * Every charging session, and the controls that start and stop one.
 *
 * Deliberately not on the commands tab. Starting and stopping a charge acts on
 * something physically happening to somebody's car, which is a different kind
 * of act from reading a configuration key, and putting them side by side would
 * train an operator to treat them alike.
 *
 * Queued stops are held in this screen rather than read back from the server.
 * They are what *this* operator asked for in *this* tab, and the point of
 * showing them is that the asking is not the doing.
 */
export const Sessions = () => {
  const sessions = useSessions()
  const [queued, setQueued] = useState<readonly QueuedStop[]>([])

  const settle = (commandId: number) =>
    setQueued(current => current.filter(item => item.commandId !== commandId))

  return (
    <section>
      <h1 className={pageTitle}>Sessions</h1>

      <div className="mt-4 space-y-4">
        <StartCharge />
        <PendingApprovals queued={queued} onSettled={settle} />
      </div>

      {sessions.isPending && <p className={`mt-4 ${subtle}`}>Loading…</p>}
      {sessions.isError && <p className="mt-4 text-sm text-red-600">{sessions.error.message}</p>}

      {sessions.data != null &&
        (sessions.data.sessions.length === 0 ? (
          <p className={`mt-4 p-6 text-center ${card} ${subtle}`}>
            No charging sessions yet. A session appears here when a charger starts one.
          </p>
        ) : (
          <div className="mt-4 space-y-4">
            <SessionTable
              sessions={sessions.data.sessions}
              renderAction={session =>
                // `Starting` too: the charge may really be running and its
                // proof simply not have arrived — a `Charging` status or a
                // reading can be a sample interval behind — and the server
                // accepts a stop for one. Withholding the button would leave an
                // operator unable to end a charge that is genuinely happening.
                session.status === 'Starting' || session.status === 'Active' ? (
                  <StopChargeButton
                    session={session}
                    onQueued={item => setQueued(current => [...current, item])}
                  />
                ) : null
              }
            />
            <OrphanNote sessions={sessions.data.sessions} />
          </div>
        ))}
    </section>
  )
}
