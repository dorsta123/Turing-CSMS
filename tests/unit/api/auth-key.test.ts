import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { verifyAuthKey } from '../../../apps/server/src/auth/auth-key.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo } from '../../../apps/server/src/db/repo/index.js'
import { reissueAuthKey } from '../../../apps/server/src/registry/reissue.js'
import { TEST_AUTH_KEY_ISSUED, apiFor } from '../../helpers/api.js'
import { TEST_AUTH_KEY, freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let app: FastifyInstance
let chargerId: number

beforeEach(async () => {
  opened = freshDb()
  app = await apiFor(opened)
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
})

afterEach(async () => {
  await app.close()
  opened.close()
})

const reissue = async (identity = 'CS-1') =>
  await app.inject({ method: 'POST', url: `/api/chargers/${identity}/auth-key` })

const hash = () => chargerRepo.findChargerById(opened.db, chargerId)?.authKeyHash ?? ''

describe('re-issuing a charger\'s key', () => {
  it('answers 200 with a new key', () => {
    // Without this, a mistyped password meant a charger that could never
    // connect and a row only fixable by hand.
    return reissue().then(response => {
      expect(response.statusCode).toBe(200)
      expect(response.json().authKey).toBe(TEST_AUTH_KEY_ISSUED)
    })
  })

  it('stores the new key as a hash the charger can authenticate against', async () => {
    const response = await reissue()
    expect(verifyAuthKey(response.json().authKey, hash())).toBe(true)
  })

  it('stops the old key working, at once', async () => {
    // The right way round: the alternative is a window in which two keys open
    // the same session, and a key replaced because it leaked would still work.
    expect(verifyAuthKey(TEST_AUTH_KEY, hash())).toBe(true)
    await reissue()
    expect(verifyAuthKey(TEST_AUTH_KEY, hash())).toBe(false)
  })

  it('tells the operator where to point the charger', async () => {
    const response = await reissue()
    expect(response.json().websocketUrl).toBe('ws://csms.test:9000/ocpp16/CS-1')
  })

  it('returns the charger, without its hash', async () => {
    const response = await reissue()
    expect(response.json().charger.identity).toBe('CS-1')
    expect(response.json().charger).not.toHaveProperty('authKeyHash')
  })

  it('changes nothing else about the charger', async () => {
    chargerRepo.updateCharger(opened.db, chargerId, {
      registrationStatus: 'Accepted',
      onboardedAt: '2026-12-01T00:00:00.000Z',
      connectionStatus: 'Online',
    })
    const response = await reissue()
    expect(response.json().charger).toMatchObject({
      registrationStatus: 'Accepted',
      onboardedAt: '2026-12-01T00:00:00.000Z',
      connectionStatus: 'Online',
      needsOnboarding: false,
    })
  })

  it('issues a different key each time', async () => {
    const app2 = await apiFor(opened, { newAuthKey: () => 'second-key-9876543210' })
    const first = await reissue()
    const second = await app2.inject({ method: 'POST', url: '/api/chargers/CS-1/auth-key' })
    expect(second.json().authKey).not.toBe(first.json().authKey)
    expect(verifyAuthKey(first.json().authKey, hash())).toBe(false)
    expect(verifyAuthKey(second.json().authKey, hash())).toBe(true)
    await app2.close()
  })

  it('answers 404 for a charger we do not have', async () => {
    const response = await reissue('CS-9')
    expect(response.statusCode).toBe(404)
  })

  it('answers 400 for a string no charger could be called', async () => {
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS%3A1/auth-key' })
    expect(response.statusCode).toBe(400)
  })

  it('leaves other chargers\' keys alone', async () => {
    const other = seedCharger(opened, { identity: 'CS-2' }).id
    await reissue()
    const otherHash = chargerRepo.findChargerById(opened.db, other)?.authKeyHash ?? ''
    expect(verifyAuthKey(TEST_AUTH_KEY, otherHash)).toBe(true)
  })
})

describe('the service behind the route', () => {
  // Reached directly as well as through the route, which answers 404 before
  // this is called: the guard here is what makes it safe to call from
  // anywhere else later.
  it('says nothing happened when there is no such charger', () => {
    expect(reissueAuthKey({ db: opened.db }, 'CS-9')).toBeUndefined()
  })

  it('writes nothing when there is no such charger', () => {
    const before = chargerRepo.findChargerById(opened.db, chargerId)?.authKeyHash
    reissueAuthKey({ db: opened.db }, 'CS-9')
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.authKeyHash).toBe(before)
  })

  it('matches the identity exactly, as OCPP identities are case-sensitive', () => {
    expect(reissueAuthKey({ db: opened.db }, 'cs-1')).toBeUndefined()
  })

  it('issues a real key when none is supplied', () => {
    // The route injects one so a test can assert on it; nothing else does.
    const reissued = reissueAuthKey({ db: opened.db }, 'CS-1')
    expect(reissued?.authKey).toMatch(/^[A-Za-z0-9_-]{20,}$/)
    expect(verifyAuthKey(reissued?.authKey ?? '', hash())).toBe(true)
  })
})
