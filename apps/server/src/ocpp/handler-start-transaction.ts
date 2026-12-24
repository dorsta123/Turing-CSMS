import type { Handler, HandlerContext } from './handlers.js'

/** What a charger told us when it opened a transaction. */
export interface StartedTransaction {
  readonly identity: string
  readonly connectorId: number
  readonly idTag: string
  readonly meterStart: number
  /** The charger's own clock, which is when charging actually began. */
  readonly startedAt: Date
  /** Ours, which is only when we were told. */
  readonly receivedAt: Date
}

export interface LiveTransaction {
  readonly ocppTransactionId: number
}

/**
 * What this handler needs of the world, as ports rather than repositories, so
 * the decisions it makes can be tested without a database.
 */
export interface StartTransactionPort {
  /** The tag's status, in OCPP's vocabulary. Authorisation lives elsewhere. */
  readonly authorize: (idTag: string) => string
  readonly findActiveOnConnector: (
    identity: string,
    connectorId: number
  ) => LiveTransaction | null
  /**
   * Close the session this connector was already carrying. What it is closed
   * as depends on whether that session was ever proven, which the adapter can
   * see and this handler cannot.
   */
  readonly closeSuperseded: (ocppTransactionId: number) => void
  /** Opens the transaction and returns the id the charger will quote back. */
  readonly startTransaction: (input: StartedTransaction) => number
  /**
   * Credit a remote start command, if one recently asked this connector to
   * begin. Optional: most charges begin because somebody plugged in a car, and
   * there is no command to credit.
   */
  readonly markRemoteStartFulfilled?: (identity: string, connectorId: number) => void
}

export interface StartOptions {
  readonly transactions: StartTransactionPort
}

/**
 * Open a transaction because the charger says one has begun.
 *
 * A transaction id is allocated even for a tag we refuse. OCPP requires both
 * fields in StartTransaction.conf, and the charge point — not us — decides what
 * to do about a refusal: it may stop immediately, or it may already be
 * delivering power. Withholding the id would leave it unable to tell us about
 * either, so we answer honestly and record the session that is happening.
 *
 * A connector that already holds an unfinished transaction means our record is
 * stale, not that the charger is wrong. The stale row is closed without a
 * meter reading for its end, because we have none and inventing one would read
 * exactly like a measured figure. Refusing instead would leave that row
 * unfinished forever and quietly falsify every later answer to "what is
 * charging right now".
 *
 * The new row is opened as `Starting`, not as a charge in progress: this frame
 * is the charge point announcing a charge, and §4.8 gives it no way to take the
 * announcement back. See TRANSACTION_STATUSES.
 */
export const startTransactionHandler = (options: StartOptions): Handler => {
  const { transactions } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    const connectorId = payload.connectorId as number
    const idTag = payload.idTag as string

    const stale = transactions.findActiveOnConnector(context.identity, connectorId)
    if (stale != null) {
      transactions.closeSuperseded(stale.ocppTransactionId)
    }

    const transactionId = transactions.startTransaction({
      identity: context.identity,
      connectorId,
      idTag,
      meterStart: payload.meterStart as number,
      startedAt: new Date(payload.timestamp as string),
      receivedAt: context.receivedAt,
    })

    // After the transaction exists, not before: a command is credited by a
    // charge having started, and until the row is written nothing has.
    transactions.markRemoteStartFulfilled?.(context.identity, connectorId)

    return {
      transactionId,
      idTagInfo: { status: transactions.authorize(idTag) },
    }
  }
}
