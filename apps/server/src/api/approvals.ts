import type { ApprovalResponse, Problem, RejectionResponse } from '@turing/shared'
import type { FastifyInstance } from 'fastify'

import { approveCharger, rejectCharger } from '../onboarding/approve.js'
import { type ApiDeps, lookupCharger } from './deps.js'

/** Never thrown: see where it is used. */
const gone = (identity: string): never => {
  throw new Error(`charger '${identity}' was found and then was not`)
}

/**
 * Deciding what happens to a charger that has asked to join.
 *
 * Both routes are POST, not PATCH: they are decisions an operator takes, with
 * consequences on the charger itself, rather than edits to a field. Sending
 * the same decision twice is harmless — approving an approved charger simply
 * asks for onboarding again, which every step of is idempotent.
 */
export const approvalRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  const { db, onboardNow } = deps

  app.post('/api/chargers/:identity/approve', (request, reply): ApprovalResponse | Problem => {
    const found = lookupCharger(db, reply, (request.params as { identity?: unknown }).identity)
    if (!found.ok) return found.problem

    // The lookup already proved the row exists, and nothing between the two
    // can remove it: one process, one writer. The `??` is narrowing rather
    // than a case, and no test can reach the other side of it.
    const result =
      approveCharger({ db, onboardNow }, found.charger.identity) ?? gone(found.charger.identity)

    deps.announceCharger?.(result.charger)

    return {
      charger: result.charger,
      // The operator is told which of the two things happened, because they
      // look identical from the charger list: configured now, or waiting for
      // the charger to call back.
      onboardingStarted: result.onboardingStarted,
    }
  })

  app.post('/api/chargers/:identity/reject', (request, reply): RejectionResponse | Problem => {
    const found = lookupCharger(db, reply, (request.params as { identity?: unknown }).identity)
    if (!found.ok) return found.problem

    const charger = rejectCharger({ db }, found.charger.identity) ?? gone(found.charger.identity)

    // Refusal takes effect at once: there is nothing to configure, and the
    // charger learns of it the next time it asks.
    deps.announceCharger?.(charger)
    return { charger }
  })
}
