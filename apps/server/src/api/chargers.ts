import {
  type ChargerDetailResponse,
  type ChargerListResponse,
  type ChargerWithKeyResponse,
  type Problem,
  createChargerSchema,
} from '@turing/shared'
import type { FastifyInstance } from 'fastify'

import { chargerRepo, configKeyRepo, connectorRepo } from '../db/repo/index.js'
import { createCharger } from '../registry/create.js'
import { reissueAuthKey } from '../registry/reissue.js'
import { type ApiDeps, lookupCharger } from './deps.js'

/** Never thrown: see where it is used. */
const gone = (identity: string): never => {
  throw new Error(`charger '${identity}' was found and then was not`)
}
import { badRequest, conflict } from './problem.js'

/**
 * Reading and creating chargers.
 *
 * Deciding their fate — approve, reject — is in approvals.ts, because those
 * two routes have an effect on a live charger and these do not.
 */
export const chargerRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  const { db } = deps

  app.get('/api/chargers', (): ChargerListResponse => ({
    chargers: chargerRepo.listChargers(db),
    connectors: connectorRepo.listAllConnectors(db),
  }))

  app.get('/api/chargers/:identity', (request, reply): ChargerDetailResponse | Problem => {
    const found = lookupCharger(db, reply, (request.params as { identity?: unknown }).identity)
    if (!found.ok) return found.problem

    // Everything the detail view shows, in one round trip: a UI that fetched
    // connectors and configuration separately would render a charger three
    // times on every refresh.
    const { charger } = found
    return {
      charger: chargerRepo.toRecord(charger),
      connectors: connectorRepo.listConnectors(db, charger.id),
      configKeys: configKeyRepo.listConfigKeys(db, charger.id),
    }
  })

  type KeyAnswer = ChargerWithKeyResponse | Problem

  app.post('/api/chargers/:identity/auth-key', (request, reply): KeyAnswer => {
    const found = lookupCharger(db, reply, (request.params as { identity?: unknown }).identity)
    if (!found.ok) return found.problem

    // The lookup proved the row exists and nothing between the two can remove
    // it: one process, one writer. Narrowing, not a case.
    const reissued =
      reissueAuthKey({ db, newAuthKey: deps.newAuthKey }, found.charger.identity) ??
      gone(found.charger.identity)

    // Same shape as creation, because it is the same event from the
    // operator's side: here is the key, once, and nowhere else.
    return {
      identity: reissued.charger.identity,
      authKey: reissued.authKey,
      websocketUrl: deps.websocketUrlFor(reissued.charger.identity),
      charger: reissued.charger,
    }
  })

  app.post('/api/chargers', (request, reply): KeyAnswer => {
    const parsed = createChargerSchema.safeParse(request.body ?? {})
    if (!parsed.success) {
      return badRequest(reply, parsed.error, 'that charger cannot be created as described')
    }

    const created = createCharger({ db, newAuthKey: deps.newAuthKey }, parsed.data)
    if (!created.ok) {
      // 409 rather than 400: nothing about the request is wrong, it is the
      // world that disagrees, and the operator may well have meant to look at
      // the charger that already exists.
      return conflict(reply, `a charger called '${parsed.data.identity}' already exists`)
    }

    // Announced before the response: a browser that created it and one that
    // merely had the fleet open should learn of it in the same moment.
    deps.announceCharger?.(created.charger)

    void reply.code(201)
    const body: ChargerWithKeyResponse = {
      identity: created.charger.identity,
      // The only time this value is ever sent. Only its hash is kept, so it
      // cannot be shown again, and the response says so by its shape: it is
      // here, once, or nowhere.
      authKey: created.authKey,
      websocketUrl: deps.websocketUrlFor(created.charger.identity),
      charger: created.charger,
    }
    return body
  })
}
