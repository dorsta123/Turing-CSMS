import type { IdTagStatus } from '@turing/shared'

import type { Handler, HandlerContext } from './handlers.js'

/** A token the whitelist knows about. */
export interface IdTagLookup {
  readonly idTag: string
  readonly status: IdTagStatus
}

/**
 * The handler's view of the whitelist.
 *
 * A port rather than the repository, so the decision — may this token charge? —
 * is testable without a database, as with the other handlers here.
 */
export interface AuthorizePort {
  readonly findIdTag: (idTag: string) => IdTagLookup | null
}

/** What we told a charger when we would not let a token charge. */
export interface AuthorizeRefusal {
  readonly identity: string
  readonly idTag: string
  /**
   * The answer as sent, not the stored status: an unknown tag has no stored
   * status at all, and `Invalid` is the whole of what we know about it.
   */
  readonly status: Exclude<AuthorizeAnswer, 'Accepted'>
  readonly at: Date
}

/**
 * The three answers this system gives.
 *
 * OCPP allows five. `Expired` and `ConcurrentTx` are states deliberately not
 * modelled, so they can never be the honest answer here.
 */
export type AuthorizeAnswer = IdTagStatus | 'Invalid'

export interface AuthorizeOptions {
  readonly idTags: AuthorizePort
  /**
   * Called when a token was refused, so the refusal survives the reply.
   *
   * "Why was this charge refused?" is a question worth being able to answer,
   * and the answer is gone the moment the frame is sent unless something
   * writes it down. What does the writing is not this handler's business.
   */
  readonly onRefusal?: (refusal: AuthorizeRefusal) => void
}

/**
 * Answer whether a token may start a charge.
 *
 * A tag absent from the whitelist is `Invalid` rather than `Blocked`. The two
 * are different facts — one token was decided against, the other was never
 * heard of — and collapsing them would make a typo and a revocation look the
 * same to anyone reading back the refusals.
 *
 * The reply carries `idTagInfo` and nothing else. `expiryDate` and
 * `parentIdTag` are real parts of the protocol that this system deliberately
 * does not model, and sending either would be inventing an answer.
 */
export const authorizeHandler = (options: AuthorizeOptions): Handler => {
  const { idTags, onRefusal } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    const idTag = payload.idTag as string
    const status: AuthorizeAnswer = idTags.findIdTag(idTag)?.status ?? 'Invalid'

    if (status !== 'Accepted') {
      onRefusal?.({ identity: context.identity, idTag, status, at: context.receivedAt })
    }

    return { idTagInfo: { status } }
  }
}
