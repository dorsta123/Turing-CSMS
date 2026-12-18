import { type ChargerRecord, identitySchema } from '@turing/shared'
import type { FastifyReply } from 'fastify'

import type { Db } from '../db/open.js'
import type { EventBus } from '../events/bus.js'
import { chargerRepo } from '../db/repo/index.js'
import type { ChargerRow } from '../db/schema/index.js'
import type { CommandRunner } from '../onboarding/command-runner.js'
import { badRequest, notFound } from './problem.js'

/**
 * What the operator API needs from the rest of the server.
 *
 * Passed in rather than imported so that a test can run the real routes
 * against its own database, and so that nothing in here decides how a charger
 * is reached or onboarded — both of those belong to whoever starts the server.
 */
export interface ApiDeps {
  readonly db: Db
  /**
   * Start an onboarding run for a charger connected right now, returning
   * false if it is not. Absent means nothing can be onboarded immediately,
   * which is what an API running without a listener does.
   */
  readonly onboardNow?: (chargerId: number) => boolean
  /**
   * The command queue to a charger connected right now, or undefined when it
   * is not. Absent means no charger can be reached, as with `onboardNow`.
   */
  readonly commandRunnerFor?: (chargerId: number) => CommandRunner | undefined
  /** Overridable so a test can assert on a known key. */
  readonly newAuthKey?: () => string
  /** The address an operator types into this charger's configuration page. */
  readonly websocketUrlFor: (identity: string) => string
  /**
   * Where live events come from. Absent means no stream: /api/events then
   * holds the connection open and sends only keep-alives, which is honest —
   * there is nothing to report rather than something withheld.
   */
  readonly events?: Pick<EventBus, 'subscribe'>
  /**
   * Announce that a charger changed, so open browsers see it without waiting
   * for a poll. A narrow capability rather than the whole bus: these routes
   * have exactly one thing to say.
   */
  readonly announceCharger?: (charger: ChargerRecord) => void
  readonly now?: () => Date
}

/** Either the charger named in the path, or the reply that explains why not. */
export type ChargerLookup =
  | { readonly ok: true, readonly charger: ChargerRow }
  | { readonly ok: false, readonly problem: ReturnType<typeof notFound> }

/**
 * Find the charger a path names.
 *
 * A malformed identity is answered 400 rather than 404: it is not a charger
 * that happens to be missing, it is a string that could never have been one,
 * and saying so is what tells an operator they typed a slash.
 */
export const lookupCharger = (
  db: Db,
  reply: FastifyReply,
  identity: unknown
): ChargerLookup => {
  const parsed = identitySchema.safeParse(identity)
  if (!parsed.success) {
    return { ok: false, problem: badRequest(reply, parsed.error, 'that is not a usable identity') }
  }

  const charger = chargerRepo.findChargerByIdentity(db, parsed.data)
  if (charger == null) {
    return { ok: false, problem: notFound(reply, `no charger called '${parsed.data}'`) }
  }
  return { ok: true, charger }
}
