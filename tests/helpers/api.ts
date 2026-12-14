import Fastify, { type FastifyInstance } from 'fastify'

import { type ApiDeps, registerApi } from '../../apps/server/src/api/index.js'
import type { OpenDatabase } from '../../apps/server/src/db/open.js'

export const TEST_AUTH_KEY_ISSUED = 'issued-key-0123456789'

/**
 * The real routes on a throwaway Fastify, driven by inject().
 *
 * No port is bound: inject() runs a request through the whole stack —
 * routing, body parsing, serialisation — without a socket, so the tests are
 * both faithful and free of port collisions.
 */
export const apiFor = async (
  opened: OpenDatabase,
  overrides: Partial<ApiDeps> = {}
): Promise<FastifyInstance> => {
  const app = Fastify()
  await registerApi(app, {
    db: opened.db,
    newAuthKey: () => TEST_AUTH_KEY_ISSUED,
    websocketUrlFor: identity => `ws://csms.test:9000/ocpp16/${identity}`,
    ...overrides,
  })
  await app.ready()
  return app
}
