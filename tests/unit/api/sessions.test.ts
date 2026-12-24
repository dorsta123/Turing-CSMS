import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import * as meterValueRepo from '../../../apps/server/src/db/repo/meter-values.js'
import * as transactionRepo from '../../../apps/server/src/db/repo/transactions.js'
import { apiFor } from '../../helpers/api.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let app: FastifyInstance

const STARTED_AT = new Date('2026-12-24T08:00:00.000Z')
const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')

beforeEach(async () => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
  app = await apiFor(opened)
})

afterEach(() => {
  opened.close()
})

const start = (connectorId = 1): number =>
  transactionRepo.startTransaction(opened.db, {
    chargerId,
    connectorId,
    idTag: 'TAG-A',
    meterStart: 1_200,
    startedAt: STARTED_AT,
    receivedAt: RECEIVED_AT,
  })

describe('GET /api/sessions/active', () => {
  it('answers the sessions running right now', async () => {
    const id = start()
    // Proven, so this really is a charge in progress rather than one the
    // charger has merely announced.
    transactionRepo.confirmTransaction(opened.db, id)
    const reply = await app.inject({ method: 'GET', url: '/api/sessions/active' })

    expect(reply.statusCode).toBe(200)
    expect(reply.json().sessions).toMatchObject([
      { ocppTransactionId: id, chargerIdentity: 'CS-1', status: 'Active' },
    ])
  })

  /**
   * A charge the charge point has announced is open, and a stop has to be able
   * to find it — but it is not yet a charge we have seen happening, and the
   * status is what keeps those two apart.
   */
  it('includes a session only announced, as Starting', async () => {
    const id = start()
    const reply = await app.inject({ method: 'GET', url: '/api/sessions/active' })

    expect(reply.json().sessions).toMatchObject([
      { ocppTransactionId: id, status: 'Starting' },
    ])
  })

  it('is a path of its own, not a session whose id is the word active', async () => {
    // Were this parsed as /api/sessions/:id it would 400 or 404 on 'active'.
    const reply = await app.inject({ method: 'GET', url: '/api/sessions/active' })
    expect(reply.statusCode).toBe(200)
    expect(reply.json()).toHaveProperty('sessions')
  })

  it('answers an empty list rather than a 404 when nothing is charging', async () => {
    const reply = await app.inject({ method: 'GET', url: '/api/sessions/active' })
    expect(reply.statusCode).toBe(200)
    expect(reply.json().sessions).toEqual([])
  })
})

describe('GET /api/sessions', () => {
  it('answers the history, newest first', async () => {
    start(1)
    const second = start(2)
    const reply = await app.inject({ method: 'GET', url: '/api/sessions' })

    expect(reply.statusCode).toBe(200)
    expect(reply.json().sessions[0].ocppTransactionId).toBe(second)
  })

  it('honours a limit', async () => {
    start(1)
    start(2)
    const reply = await app.inject({ method: 'GET', url: '/api/sessions?limit=1' })
    expect(reply.json().sessions).toHaveLength(1)
  })

  it('refuses a limit beyond the cap rather than quietly shrinking it', async () => {
    const reply = await app.inject({ method: 'GET', url: '/api/sessions?limit=5000' })
    expect(reply.statusCode).toBe(400)
  })
})

describe('GET /api/sessions/:id', () => {
  it('answers the session and the readings behind it', async () => {
    const id = start()
    meterValueRepo.insertReadings(opened.db, chargerId, [
      {
        identity: 'CS-1',
        ocppTransactionId: id,
        connectorId: 1,
        sampledAt: new Date('2026-12-24T08:30:00.000Z'),
        receivedAt: RECEIVED_AT,
        measurand: 'Energy.Active.Import.Register',
        phase: null,
        unit: 'Wh',
        context: null,
        location: null,
        value: 9_200,
      },
    ])

    const reply = await app.inject({ method: 'GET', url: `/api/sessions/${id}` })

    expect(reply.statusCode).toBe(200)
    expect(reply.json().session).toMatchObject({ ocppTransactionId: id })
    expect(reply.json().readings).toMatchObject([{ energyWh: 9_200 }])
  })

  it('answers 404 for a transaction nobody has', async () => {
    const reply = await app.inject({ method: 'GET', url: '/api/sessions/4242' })
    expect(reply.statusCode).toBe(404)
  })

  it('answers 400 for an id that could never be one', async () => {
    const reply = await app.inject({ method: 'GET', url: '/api/sessions/not-a-number' })
    expect(reply.statusCode).toBe(400)
  })
})
