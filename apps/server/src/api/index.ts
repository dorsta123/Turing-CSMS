import type { FastifyInstance } from 'fastify'

import { approvalRoutes } from './approvals.js'
import { chargerRoutes } from './chargers.js'
import { commandRoutes } from './commands.js'
import { eventLogRoutes } from './event-log.js'
import { eventRoutes } from './events.js'
import type { ApiDeps } from './deps.js'
import { sessionRoutes } from './sessions.js'
import { settingsRoutes } from './settings.js'

export type { ApiDeps } from './deps.js'
export type { Problem } from './problem.js'

/**
 * Put the operator API on a Fastify instance.
 *
 * It takes an instance rather than making one: the process owns the server,
 * its logging and its shutdown, and a test owns a throwaway it can inject
 * requests into without binding a port.
 */
export const registerApi = async (app: FastifyInstance, deps: ApiDeps): Promise<void> => {
  await app.register(chargerRoutes(deps))
  await app.register(approvalRoutes(deps))
  await app.register(commandRoutes(deps))
  await app.register(sessionRoutes(deps))
  await app.register(settingsRoutes(deps))
  await app.register(eventRoutes(deps))
  await app.register(eventLogRoutes(deps))
}
