import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { verifyAuthKey } from '../../../apps/server/src/auth/auth-key.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, configKeyRepo, connectorRepo } from '../../../apps/server/src/db/repo/index.js'
import { TEST_AUTH_KEY_ISSUED, apiFor } from '../../helpers/api.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let app: FastifyInstance

beforeEach(async () => {
  opened = freshDb()
  app = await apiFor(opened)
})

afterEach(async () => {
  await app.close()
  opened.close()
})

const post = async (url: string, payload?: unknown) =>
  await app.inject({ method: 'POST', url, payload: payload as never })

const create = async (payload: Record<string, unknown>) => await post('/api/chargers', payload)

describe('creating a charger', () => {
  it('answers 201 with the charger it made', async () => {
    const response = await create({ identity: 'CS-1' })
    expect(response.statusCode).toBe(201)
    expect(response.json().charger).toMatchObject({
      identity: 'CS-1',
      registrationStatus: 'Pending',
      connectionStatus: 'NeverSeen',
    })
  })

  it('writes the row', async () => {
    await create({ identity: 'CS-1' })
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-1')).toBeDefined()
  })

  it('hands back the auth key, once', async () => {
    const created = await create({ identity: 'CS-1' })
    expect(created.json().authKey).toBe(TEST_AUTH_KEY_ISSUED)
    // Nowhere else, ever: only a hash is kept, so there is nothing to show.
    const fetched = await app.inject({ method: 'GET', url: '/api/chargers/CS-1' })
    expect(JSON.stringify(fetched.json())).not.toContain(TEST_AUTH_KEY_ISSUED)
    const list = await app.inject({ method: 'GET', url: '/api/chargers' })
    expect(JSON.stringify(list.json())).not.toContain(TEST_AUTH_KEY_ISSUED)
  })

  it('stores the key as a hash the charger can authenticate against', async () => {
    const created = await create({ identity: 'CS-1' })
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-1')
    expect(row?.authKeyHash).not.toBe(created.json().authKey)
    expect(verifyAuthKey(created.json().authKey, row?.authKeyHash ?? '')).toBe(true)
  })

  it('never puts the hash in a response', async () => {
    const created = await create({ identity: 'CS-1' })
    expect(created.json().charger).not.toHaveProperty('authKeyHash')
  })

  it('tells the operator where to point the charger', async () => {
    const created = await create({ identity: 'CS-1' })
    expect(created.json().websocketUrl).toBe('ws://csms.test:9000/ocpp16/CS-1')
  })

  it('creates a row per connector, and connector 0', async () => {
    const created = await create({ identity: 'CS-1', connectorCount: 3 })
    const id = created.json().charger.id as number
    // So the UI has something to show before the charger has ever spoken.
    expect(connectorRepo.listConnectors(opened.db, id).map(c => c.connectorNumber))
      .toEqual([0, 1, 2, 3])
  })

  it('defaults to one connector and a five-minute heartbeat', async () => {
    const created = await create({ identity: 'CS-1' })
    expect(created.json().charger).toMatchObject({
      connectorCount: 1,
      heartbeatIntervalS: 300,
    })
  })

  it('keeps what the operator said about the hardware', async () => {
    const created = await create({
      identity: 'CS-1',
      vendor: 'ACME',
      model: 'Fast50',
      serialNumber: 'SN-0001',
      firmwareVersion: '1.2.3',
      connectorCount: 2,
      heartbeatIntervalS: 60,
    })
    expect(created.json().charger).toMatchObject({
      vendor: 'ACME',
      model: 'Fast50',
      serialNumber: 'SN-0001',
      firmwareVersion: '1.2.3',
      connectorCount: 2,
      heartbeatIntervalS: 60,
    })
  })

  it('starts the charger Pending, never Accepted', async () => {
    // The row says "we expect this charger to call". Nothing more is claimed
    // until it does and is onboarded.
    const created = await create({ identity: 'CS-1' })
    expect(created.json().charger).toMatchObject({
      registrationStatus: 'Pending',
      needsOnboarding: false,
      onboardedAt: null,
    })
  })

  it('refuses an identity that is already taken', async () => {
    await create({ identity: 'CS-1' })
    const again = await create({ identity: 'CS-1' })
    // 409 rather than 400: nothing about the request is wrong, it is the
    // world that disagrees.
    expect(again.statusCode).toBe(409)
    expect(again.json().error).toContain('CS-1')
  })

  it('leaves the first charger\'s key working after a refused duplicate', async () => {
    const first = await create({ identity: 'CS-1' })
    await create({ identity: 'CS-1' })
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-1')
    expect(verifyAuthKey(first.json().authKey, row?.authKeyHash ?? '')).toBe(true)
  })

  it('creates nothing at all when the identity is taken', async () => {
    await create({ identity: 'CS-1', connectorCount: 1 })
    await create({ identity: 'CS-1', connectorCount: 9 })
    expect(chargerRepo.countChargers(opened.db)).toBe(1)
    const id = chargerRepo.findChargerByIdentity(opened.db, 'CS-1')?.id ?? 0
    expect(connectorRepo.listConnectors(opened.db, id)).toHaveLength(2)
  })

  it('distinguishes identities that differ only in case', async () => {
    // OCPP identities are compared case-sensitively, so these are two
    // chargers and refusing the second would be wrong.
    expect((await create({ identity: 'CS-1' })).statusCode).toBe(201)
    expect((await create({ identity: 'cs-1' })).statusCode).toBe(201)
  })
})

describe('refusing to create a charger', () => {
  const rejects = async (payload: Record<string, unknown>, field: string) => {
    const response = await create(payload)
    expect(response.statusCode).toBe(400)
    expect(response.json().details.map((d: { path: string }) => d.path)).toContain(field)
    expect(chargerRepo.countChargers(opened.db)).toBe(0)
  }

  it('wants an identity', async () => {
    await rejects({}, 'identity')
  })

  it('refuses an identity with a slash, which would split the path', async () => {
    await rejects({ identity: 'CS/1' }, 'identity')
  })

  it('refuses an identity with a colon, which Basic auth would split', async () => {
    await rejects({ identity: 'CS:1' }, 'identity')
  })

  it('refuses an empty identity', async () => {
    await rejects({ identity: '' }, 'identity')
  })

  it('refuses an identity longer than a URL should carry', async () => {
    await rejects({ identity: 'C'.repeat(65) }, 'identity')
  })

  it('refuses no connectors, and more than a charge point can have', async () => {
    await rejects({ identity: 'CS-1', connectorCount: 0 }, 'connectorCount')
    await rejects({ identity: 'CS-1', connectorCount: 65 }, 'connectorCount')
  })

  it('refuses a fractional connector count', async () => {
    await rejects({ identity: 'CS-1', connectorCount: 1.5 }, 'connectorCount')
  })

  it('refuses a heartbeat interval outside what OCPP makes sense at', async () => {
    await rejects({ identity: 'CS-1', heartbeatIntervalS: 9 }, 'heartbeatIntervalS')
    await rejects({ identity: 'CS-1', heartbeatIntervalS: 86_401 }, 'heartbeatIntervalS')
  })

  it('refuses hardware strings longer than the OCPP fields', async () => {
    await rejects({ identity: 'CS-1', vendor: 'v'.repeat(21) }, 'vendor')
    await rejects({ identity: 'CS-1', serialNumber: 's'.repeat(26) }, 'serialNumber')
  })

  it('refuses a body that is not an object', async () => {
    const response = await create([] as unknown as Record<string, unknown>)
    expect(response.statusCode).toBe(400)
  })

  it('says nothing about the database when it refuses', async () => {
    const response = await create({ identity: 'CS/1' })
    expect(JSON.stringify(response.json())).not.toMatch(/sqlite|insert into|stack/i)
  })
})

describe('listing chargers', () => {
  it('answers an empty fleet with an empty list', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/chargers' })
    expect(response.statusCode).toBe(200)
    expect(response.json()).toEqual({ chargers: [], connectors: [] })
  })

  it('carries every charger\'s connectors alongside, for the fleet table', async () => {
    seedCharger(opened, { identity: 'CS-A', connectorCount: 2 })
    seedCharger(opened, { identity: 'CS-B', connectorCount: 1 })

    const body = (await app.inject({ method: 'GET', url: '/api/chargers' })).json()

    // Three sockets and two charge points: connector 0 is included, because
    // dropping it is the fleet screen's decision rather than the API's.
    expect(body.connectors).toHaveLength(5)
    expect(body.connectors.filter((c: { connectorNumber: number }) => c.connectorNumber === 0))
      .toHaveLength(2)
  })

  it('lists every charger', async () => {
    seedCharger(opened, { identity: 'CS-2' })
    seedCharger(opened, { identity: 'CS-1' })
    const response = await app.inject({ method: 'GET', url: '/api/chargers' })
    expect(response.json().chargers.map((c: { identity: string }) => c.identity))
      .toEqual(['CS-1', 'CS-2'])
  })

  it('never lists a credential hash', async () => {
    seedCharger(opened, { identity: 'CS-1' })
    const response = await app.inject({ method: 'GET', url: '/api/chargers' })
    expect(response.json().chargers[0]).not.toHaveProperty('authKeyHash')
  })
})

describe('one charger in detail', () => {
  beforeEach(() => {
    const id = seedCharger(opened, { identity: 'CS-1', connectorCount: 2 }).id
    connectorRepo.recordConnectorStatus(opened.db, id, 1, {
      status: 'Available',
      errorCode: 'NoError',
      reportedAt: new Date('2026-12-14T12:00:00.000Z'),
      receivedAt: new Date('2026-12-14T12:00:01.000Z'),
    })
    configKeyRepo.recordConfigKeys(
      opened.db,
      id,
      [{ key: 'HeartbeatInterval', value: '300', readonly: false }],
      new Date('2026-12-14T12:00:00.000Z')
    )
  })

  it('answers with the charger, its connectors and its configuration', async () => {
    // One round trip: a UI fetching these separately would render the charger
    // three times on every refresh.
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS-1' })
    expect(response.statusCode).toBe(200)
    expect(response.json().charger.identity).toBe('CS-1')
    expect(response.json().connectors).toHaveLength(3)
    expect(response.json().configKeys.map((k: { key: string }) => k.key))
      .toEqual(['HeartbeatInterval'])
  })

  it('shows what a connector last reported', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS-1' })
    const connectors = response.json().connectors as { connectorNumber: number, status: string }[]
    expect(connectors.find(c => c.connectorNumber === 1)?.status).toBe('Available')
  })

  it('never shows the credential hash', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS-1' })
    expect(response.json().charger).not.toHaveProperty('authKeyHash')
    expect(JSON.stringify(response.json())).not.toContain('scrypt$')
  })

  it('answers 404 for a charger we do not have', async () => {
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS-9' })
    expect(response.statusCode).toBe(404)
    expect(response.json().error).toContain('CS-9')
  })

  it('answers 404 for an identity differing only in case', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/chargers/cs-1' })).statusCode).toBe(404)
  })

  it('answers 400 for a string no charger could be called', async () => {
    // Not a charger that happens to be missing: a string that could never
    // have been one. Saying so is what tells an operator they typed a colon.
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS%3A1' })
    expect(response.statusCode).toBe(400)
    expect(response.json().details[0].path).toBe('')
  })
})
