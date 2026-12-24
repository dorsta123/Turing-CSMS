import type { ChargerRecord } from '@turing/shared'

import { useApproveCharger, useRejectCharger } from '../query/chargers.js'
import { buttonDanger, buttonPrimary, card, subtle } from '../ui/styles.js'

/**
 * The decision a charger is waiting on, or the decision already taken.
 *
 * Approving does **not** make a charger `Accepted`. §4.2.1's `Pending` is
 * precisely "accepted, still being configured" — a charge point in that state
 * sends nothing except what the CSMS triggers, which is what the onboarding run
 * relies on. Only a finished onboarding run moves the row to `Accepted`.
 *
 * That leaves `needsOnboarding` as the one durable trace of the operator's
 * decision, so it is read back here. Without it an approved charger reads as
 * plainly `Pending` on any freshly opened page and is offered for approval
 * again — which is how CS-EVLINK-00003, a station that never sends a
 * BootNotification and so can never finish onboarding, came to be approved
 * twice with nothing on screen to show for either.
 *
 * Approving in this session says which of two things happened, because they
 * look identical afterwards: configuration ran now, or the charger has yet to
 * call back.
 */
export const Approval = ({ charger }: { charger: ChargerRecord }) => {
  const approve = useApproveCharger()
  const reject = useRejectCharger()

  // The richer of the two answers, and only available in the session that did
  // the approving: whether the configuration run started immediately.
  if (approve.data != null) {
    return (
      <section aria-label="Approval" className={`p-4 ${card}`}>
        <p className="text-sm">
          {approve.data.onboardingStarted
            ? 'Approved. Configuration is being written now.'
            : 'Approved. Configuration will be written when the charger next connects.'}
        </p>
      </section>
    )
  }

  if (charger.registrationStatus !== 'Pending') return null

  // Approved already, and waiting on configuration rather than on a person.
  // Read from the charger the server sent, so it survives a reload.
  if (charger.needsOnboarding) {
    return (
      <section aria-label="Approval" className={`p-4 ${card}`}>
        <h2 className="text-sm font-medium">Approved, and waiting to be configured</h2>
        <p className={`mt-1 ${subtle}`}>
          It stays Pending until its configuration has been written, which is what Pending is
          for: the charger sends nothing of its own while we are still setting it up. If it
          never announces itself with a BootNotification, that configuration cannot start.
        </p>
      </section>
    )
  }

  const busy = approve.isPending || reject.isPending

  return (
    <section aria-label="Approval" className={`p-4 ${card}`}>
      <h2 className="text-sm font-medium">This charger is waiting to be accepted</h2>
      <p className={`mt-1 ${subtle}`}>
        Until it is approved we answer every BootNotification with Pending, which tells it to ask
        again. Approving it also writes our configuration to it, if it is connected now.
      </p>

      <div className="mt-3 flex gap-2">
        <button
          type="button"
          className={buttonPrimary}
          disabled={busy}
          onClick={() => approve.mutate(charger.identity)}
        >
          Approve
        </button>
        <button
          type="button"
          className={buttonDanger}
          disabled={busy}
          onClick={() => reject.mutate(charger.identity)}
        >
          Reject
        </button>
      </div>

      {approve.isError && <p className="mt-3 text-sm text-red-600">{approve.error.message}</p>}
      {reject.isError && <p className="mt-3 text-sm text-red-600">{reject.error.message}</p>}
    </section>
  )
}
