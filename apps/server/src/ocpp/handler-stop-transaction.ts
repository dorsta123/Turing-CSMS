import type { Handler, HandlerContext } from './handlers.js'

/** What a charger told us when it stopped a transaction we never issued. */
export interface OrphanedStop {
  readonly identity: string
  readonly ocppTransactionId: number
  readonly meterStop: number
  /** The charger's own clock, which is when this actually happened. */
  readonly stoppedAt: Date
  /** Ours, which is only when we heard about it. */
  readonly receivedAt: Date
  readonly stopReason: string | null
  readonly idTag: string | null
}

/**
 * What writing down an orphaned stop actually did.
 *
 * The three are different facts about the same frame, and only the first can
 * credit a command:
 *
 * - `StopAbsorbed` — we issued this transaction and later orphaned it, and its
 *   ending has only now reached us. It is the session our command named.
 * - `OrphanCreated` — we have never seen this id before. A command of ours
 *   cannot have asked for the end of a session we never knew had begun, even
 *   if the numbers happen to match.
 * - `AlreadyStopped` — the transaction already had an ending. Nothing new.
 */
export type OrphanedStopOutcome = 'StopAbsorbed' | 'OrphanCreated' | 'AlreadyStopped'

/** A transaction we do know about, and the reading it opened with. */
export interface ActiveTransaction {
  readonly ocppTransactionId: number
  /** Null on a row we only ever learned the end of. */
  readonly meterStart: number | null
}

/** How a transaction we did issue was closed. */
export interface CompletedStop {
  readonly ocppTransactionId: number
  readonly meterStop: number
  readonly stoppedAt: Date
  readonly receivedAt: Date
  readonly stopReason: string | null
  /**
   * Derived here rather than in SQL so the one case that matters stays
   * explicit: without a start reading there is no energy, and null says so. A
   * zero would be indistinguishable from a session that genuinely drew nothing.
   */
  readonly energyWh: number | null
}

/**
 * The handler's view of stored transactions.
 *
 * A port rather than the repository itself, so the decision this handler makes
 * — is this stop orphaned? — can be tested without a database, in the same way
 * `StatusNotification` is tested through its `onStatus` callback.
 */
export interface StopTransactionPort {
  readonly findActive: (ocppTransactionId: number) => ActiveTransaction | null
  readonly recordOrphanedStop: (input: OrphanedStop) => OrphanedStopOutcome
  readonly completeTransaction: (input: CompletedStop) => void
  /**
   * Credit a remote stop command, if one asked for this transaction to end.
   *
   * Optional, because a charger stopping on its own is the ordinary case and
   * most deployments of this handler have no command to credit.
   */
  readonly markRemoteStopFulfilled?: (ocppTransactionId: number) => void
}

export interface StopOptions {
  readonly transactions: StopTransactionPort
}

/**
 * Close out a transaction the charger says has ended.
 *
 * A `transactionId` we never issued is the normal case, not the exceptional
 * one: chargers buffer frames while offline and flush them on reconnect, and
 * restarting the CSMS mid-session guarantees one. So an unknown id is written
 * down as an orphan rather than refused. Refusing would make the charger retry
 * the same frame for hours, and we would still not learn anything from it.
 *
 * Nothing is inferred to fill the gaps. There is no `meterStart` and the frame
 * does not say which connector it was, so those stay unknown — a fabricated
 * energy figure reads exactly like a measured one, and is worse than a missing
 * one for anything asking the question later.
 *
 * The reply is `{}`. `idTagInfo` is optional in StopTransaction.conf, and we
 * have no authorisation opinion to offer about a session we never saw begin.
 */
export const stopTransactionHandler = (options: StopOptions): Handler => {
  const { transactions } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    const ocppTransactionId = payload.transactionId as number
    const meterStop = payload.meterStop as number
    const stoppedAt = new Date(payload.timestamp as string)
    const stopReason = (payload.reason as string | undefined) ?? null

    const active = transactions.findActive(ocppTransactionId)

    if (active == null) {
      const outcome = transactions.recordOrphanedStop({
        identity: context.identity,
        ocppTransactionId,
        meterStop,
        stoppedAt,
        receivedAt: context.receivedAt,
        stopReason,
        idTag: (payload.idTag as string | undefined) ?? null,
      })

      // A remote stop is fulfilled by the charge ending, and a charge can end
      // on a session we had lost track of just as truly as on one we were
      // watching: refusing to credit it would leave an operator's request
      // reading Accepted forever after it had plainly been carried out. A
      // transaction we never issued is withheld all the same — see the outcomes.
      if (outcome === 'StopAbsorbed') {
        transactions.markRemoteStopFulfilled?.(ocppTransactionId)
      }
    } else {
      transactions.completeTransaction({
        ocppTransactionId,
        meterStop,
        stoppedAt,
        receivedAt: context.receivedAt,
        stopReason,
        energyWh: active.meterStart == null ? null : meterStop - active.meterStart,
      })

      // Only here, and only now. A charger answering Accepted to a remote stop
      // has agreed to do something, not done it; this frame is the doing. An
      // operator told "stopped" on the acknowledgement alone would be told
      // something that is not yet true, and sometimes never becomes true.
      transactions.markRemoteStopFulfilled?.(ocppTransactionId)
    }

    return {}
  }
}
