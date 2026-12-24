import { useApproveCommand, useRejectCommand } from '../query/sessions.js'
import { buttonDanger, buttonPrimary, card, wire } from '../ui/styles.js'
import type { QueuedStop } from './StopChargeButton.js'

export interface PendingApprovalsProps {
  readonly queued: readonly QueuedStop[]
  readonly onSettled: (commandId: number) => void
}

/**
 * Stop requests that have not reached a charger yet.
 *
 * This region exists to prevent one specific mistake: believing a charge has
 * ended because a button was pressed. Nothing has been sent while a row is
 * here — the server holds the command at `PendingApproval` — so the wording
 * says waiting, and the row stays until somebody decides.
 */
export const PendingApprovals = ({ queued, onSettled }: PendingApprovalsProps) => {
  const approve = useApproveCommand()
  const reject = useRejectCommand()

  if (queued.length === 0) return null

  return (
    <section
      aria-label="Waiting for approval"
      className={`p-4 ${card} border-amber-200 bg-amber-50`}
    >
      <h2 className="text-sm font-semibold text-amber-900">Waiting for approval</h2>
      <p className="mt-1 text-sm text-amber-800">
        These requests have not been sent to a charger. A charge keeps running until somebody
        approves stopping it.
      </p>

      <ul className="mt-3 space-y-2">
        {queued.map(item => (
          <li key={item.commandId} className="flex items-center gap-3 text-sm text-amber-900">
            <span className="grow">
              Stop transaction <span className={wire}>{item.transactionId}</span> on{' '}
              <span className={wire}>{item.identity}</span>
            </span>
            <button
              type="button"
              className={buttonPrimary}
              disabled={approve.isPending}
              onClick={() =>
                approve.mutate(item.commandId, { onSuccess: () => onSettled(item.commandId) })
              }
            >
              Approve
            </button>
            <button
              type="button"
              className={buttonDanger}
              disabled={reject.isPending}
              onClick={() =>
                reject.mutate(item.commandId, { onSuccess: () => onSettled(item.commandId) })
              }
            >
              Reject
            </button>
          </li>
        ))}
      </ul>
    </section>
  )
}
