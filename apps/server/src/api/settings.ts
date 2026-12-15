import { type Problem, type Settings, settingsSchema } from '@turing/shared'
import type { FastifyInstance } from 'fastify'

import { settingsRepo } from '../db/repo/index.js'
import type { ApiDeps } from './deps.js'
import { badRequest } from './problem.js'

/**
 * The settings an operator can change while the server runs.
 *
 * PATCH rather than PUT: the body names the settings to change and leaves the
 * rest alone, so adding a setting later cannot make an old client silently
 * reset it by omission.
 */
export const settingsRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  const { db } = deps

  app.get('/api/settings', (): Settings => settingsRepo.readSettings(db))

  app.patch('/api/settings', (request, reply): Settings | Problem => {
    const parsed = settingsSchema.partial().safeParse(request.body ?? {})
    if (!parsed.success) {
      return badRequest(reply, parsed.error, 'those are not settings that can be changed')
    }
    // Read back rather than echoed: what the server now believes is the only
    // answer worth having, and a setting this build does not know about is
    // not in it.
    return settingsRepo.writeSettings(db, parsed.data)
  })
}
