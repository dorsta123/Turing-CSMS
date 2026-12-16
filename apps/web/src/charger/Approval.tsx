import type { ChargerRecord } from '@turing/shared'

import { useApproveCharger, useRejectCharger } from '../query/chargers.js'
import { buttonDanger, buttonPrimary, card, subtle } from '../ui/styles.js'

/**
 * The decision a Pending charger is waiting on.
 *
 * Shown only while it is Pending. An approved charger has nothing to decide,
 * and a rejected one is refused at its next BootNotification rather than
 * waiting on anything.
 *
 * Approving says which of two things happened, because they look identical
 * afterwards: configuration ran now, or the charger has yet to call back.
 */
export const Approval = ({ charger }: { charger: ChargerRecord }) => {
  const approve = useApproveCharger()
  const reject = useRejectCharger()

  // The answer outlives the question. Approving makes the charger Accepted,
  // which is exactly what hides this panel — so a note that said configuration
  // had started would be destroyed by the update it was reporting.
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
