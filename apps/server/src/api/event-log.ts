import type { FastifyInstance } from 'fastify'
import { z } from 'zod'

import {
  DEFAULT_EVENT_PAGE,
  type DomainEventRecord,
  MAX_EVENT_PAGE,
  readEventsSince,
} from '../db/repo/domain-events.js'
import type { ApiDeps } from './deps.js'
import { badRequest, type Problem } from './problem.js'

/**
 * A page of the event log, and where the reader has got to.
 *
 * `cursor` is the point of the envelope. A reader that had to find the highest
 * `seq` in `events` itself would have nothing to send back on an empty page,
 * and would quietly rewind to where it started — so the server says where the
 * page ended, and on an empty page that is simply where the reader already was.
 */
export interface EventLogResponse {
  readonly events: readonly DomainEventRecord[]
  readonly cursor: number
}

/**
 * How much of the log to hand over.
 *
 * `since` is exclusive and defaults to the beginning, because a reader with no
 * stored position has not seen anything yet. Coerced from the query string,
 * which is always text.
 */
const cursorSchema = z.object({
  since: z.coerce.number().int().min(0).default(0),
  limit: z.coerce.number().int().min(1).max(MAX_EVENT_PAGE).default(DEFAULT_EVENT_PAGE),
})

/**
 * The event log, read by cursor.
 *
 * A separate path from `/api/events`, which is the SSE stream and hijacks the
 * socket: one connection that never ends cannot also be a request that
 * answers. The two are complements rather than alternatives — the stream says
 * that something happened, this says what, in order, including everything that
 * happened while nothing was listening.
 *
 * That last part is why this exists at all. An agent is not connected between
 * its turns: it wakes, reads, acts, and stops. A live stream would lose
 * precisely the interval it was away for, which is the interval it needs.
 */
export const eventLogRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  const { db } = deps

  app.get('/api/event-log', (request, reply): EventLogResponse | Problem => {
    const parsed = cursorSchema.safeParse(request.query ?? {})
    if (!parsed.success) {
      return badRequest(reply, parsed.error, 'that is not a usable cursor')
    }

    const events = readEventsSince(db, parsed.data)
    return {
      events,
      // The end of this page, or where the reader already was when there is
      // no page. Never a rewind.
      cursor: events.at(-1)?.seq ?? parsed.data.since,
    }
  })
}
