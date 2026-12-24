import { useStopCharge } from '../query/sessions.js'
import { buttonQuiet } from '../ui/styles.js'
import type { SessionRecord } from './records.js'

export interface StopChargeButtonProps {
  readonly session: SessionRecord
  /** Told what was queued, so the screen can offer it for approval. */
  readonly onQueued: (queued: QueuedStop) => void
}

export interface QueuedStop {
  readonly commandId: number
  readonly identity: string
  readonly transactionId: number
}

/**
 * Ask for a running charge to be stopped.
 *
 * The button is quiet rather than dangerous-looking: pressing it does not stop
 * anything. It queues a request for a person to approve, and dressing it as the
 * irreversible act would misdescribe which step is the dangerous one.
 */
export const StopChargeButton = ({ session, onQueued }: StopChargeButtonProps) => {
  const stop = useStopCharge()

  return (
    <button
      type="button"
      className={buttonQuiet}
      disabled={stop.isPending || stop.isSuccess}
      onClick={() =>
        stop.mutate(
          { identity: session.chargerIdentity, transactionId: session.ocppTransactionId },
          {
            onSuccess: ({ commandId }) =>
              onQueued({
                commandId,
                identity: session.chargerIdentity,
                transactionId: session.ocppTransactionId,
              }),
          }
        )
      }
    >
      {stop.isSuccess ? 'Requested' : 'Stop charge'}
    </button>
  )
}
