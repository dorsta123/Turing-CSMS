import type { SessionDetailResponse, SessionListResponse } from '@turing/shared'
import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import { listReadings } from '../db/repo/meter-values.js'
import {
  DEFAULT_SESSION_PAGE,
  MAX_SESSION_PAGE,
  findSession,
  listActiveSessions,
  listSessions,
} from '../db/repo/sessions.js'
import type { ApiDeps } from './deps.js'
import { badRequest, notFound, type Problem } from './problem.js'

/** Coerced, because a query string is always text. */
const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(MAX_SESSION_PAGE).default(DEFAULT_SESSION_PAGE),
})

/**
 * The id a charger quotes: a positive integer, never a UUID.
 *
 * Parsed rather than trusted so that a path which could never be a transaction
 * is answered 400 — the same distinction the charger lookup makes. "not a
 * number" is a typo, and saying so is more useful than pretending we looked.
 */
const idSchema = z.coerce.number().int().positive()

/**
 * What is charging, what has charged, and how one session went.
 *
 * Phase 3 gave the handlers somewhere to write a session down; until these
 * routes existed nothing could read one back, so a charge that was recorded
 * correctly was still invisible to an operator and to an agent.
 *
 * `/active` is declared as its own literal path. Fastify matches a static
 * segment before a parametric one, so it would win regardless — but relying on
 * that silently would leave the two a rename apart from colliding, and a
 * session whose id parsed as `active` is not a thing that can exist.
 */
export const sessionRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  const { db } = deps

  app.get('/api/sessions/active', (): SessionListResponse => ({
    sessions: listActiveSessions(db),
  }))

  app.get('/api/sessions', (request, reply): SessionListResponse | Problem => {
    const parsed = pageSchema.safeParse(request.query ?? {})
    if (!parsed.success) {
      return badRequest(reply, parsed.error, 'that is not a usable page of sessions')
    }
    return { sessions: listSessions(db, parsed.data) }
  })

  app.get('/api/sessions/:id', (request, reply): SessionDetailResponse | Problem => {
    const parsed = idSchema.safeParse((request.params as { id: string }).id)
    if (!parsed.success) {
      return badRequest(reply, parsed.error, 'that is not a usable transaction id')
    }

    const session = findSession(db, parsed.data)
    if (session == null) {
      return notFound(reply, `no session numbered ${parsed.data}`)
    }

    // The readings travel with the session: the only reason to open one is to
    // see how it went, and a chart fetched separately shows an empty axis first.
    return { session, readings: listReadings(db, parsed.data) }
  })
}
