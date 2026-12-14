import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo } from '../../../apps/server/src/db/repo/index.js'
import { apiFor } from '../../helpers/api.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let onboarded: number[]
let chargerId: number

beforeEach(() => {
  opened = freshDb()
  onboarded = []
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
})

afterEach(() => {
  opened.close()
})

/** An API whose onboarding either runs now or reports the charger absent. */
const apiWith = async (connected: boolean): Promise<FastifyInstance> =>
  await apiFor(opened, {
    onboardNow: id => {
      onboarded.push(id)
      return connected
    },
  })

const row = () => chargerRepo.findChargerById(opened.db, chargerId)

describe('approving a charger', () => {
  it('answers 200 with the charger', async () => {
    const app = await apiWith(true)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(response.statusCode).toBe(200)
    expect(response.json().charger.identity).toBe('CS-1')
    await app.close()
  })

  it('asks for the charger to be onboarded', async () => {
    const app = await apiWith(true)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(onboarded).toEqual([chargerId])
    await app.close()
  })

  it('says whether the run started', async () => {
    // The two look identical from the charger list: configured now, or
    // waiting for the charger to call back.
    const live = await apiWith(true)
    expect((await live.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' }))
      .json().onboardingStarted).toBe(true)
    await live.close()

    const offline = await apiWith(false)
    expect((await offline.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' }))
      .json().onboardingStarted).toBe(false)
    await offline.close()
  })

  it('leaves an offline charger wanting onboarding', async () => {
    const app = await apiWith(false)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    // Not an error and not lost: its next BootNotification picks the work up.
    expect(response.statusCode).toBe(200)
    expect(row()?.needsOnboarding).toBe(true)
    await app.close()
  })

  it('does not call the charger Accepted by itself', async () => {
    const app = await apiWith(false)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(response.json().charger.registrationStatus).toBe('Pending')
    await app.close()
  })

  it('reports what onboarding left behind when it ran', async () => {
    const app = await apiFor(opened, {
      onboardNow: id => {
        chargerRepo.updateCharger(opened.db, id, {
          registrationStatus: 'Accepted',
          needsOnboarding: false,
        })
        return true
      },
    })
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(response.json().charger).toMatchObject({
      registrationStatus: 'Accepted',
      needsOnboarding: false,
    })
    await app.close()
  })

  it('works with nothing able to onboard at all', async () => {
    // An API running without a listener, which is what a test or a migration
    // run has.
    const app = await apiFor(opened)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(response.statusCode).toBe(200)
    expect(response.json().onboardingStarted).toBe(false)
    expect(row()?.needsOnboarding).toBe(true)
    await app.close()
  })

  it('can be sent twice', async () => {
    // Approving an approved charger asks for onboarding again, which every
    // step of is idempotent.
    const app = await apiWith(true)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    const again = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(again.statusCode).toBe(200)
    expect(onboarded).toEqual([chargerId, chargerId])
    await app.close()
  })

  it('answers 404 for a charger we do not have, and onboards nothing', async () => {
    const app = await apiWith(true)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-9/approve' })
    expect(response.statusCode).toBe(404)
    expect(onboarded).toEqual([])
    await app.close()
  })

  it('answers 400 for a string no charger could be called', async () => {
    const app = await apiWith(true)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS%2F1/approve' })
    expect(response.statusCode).toBe(400)
    expect(onboarded).toEqual([])
    await app.close()
  })

  it('never returns the credential hash', async () => {
    const app = await apiWith(true)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(response.json().charger).not.toHaveProperty('authKeyHash')
    await app.close()
  })

  it('touches only the charger named', async () => {
    const other = seedCharger(opened, { identity: 'CS-2' }).id
    const app = await apiWith(true)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(chargerRepo.findChargerById(opened.db, other)?.needsOnboarding).toBe(false)
    await app.close()
  })
})

describe('rejecting a charger', () => {
  it('answers 200 and refuses it at once', async () => {
    const app = await apiWith(true)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    expect(response.statusCode).toBe(200)
    expect(response.json().charger.registrationStatus).toBe('Rejected')
    expect(row()?.registrationStatus).toBe('Rejected')
    await app.close()
  })

  it('starts no onboarding run', async () => {
    const app = await apiWith(true)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    expect(onboarded).toEqual([])
    await app.close()
  })

  it('clears an approval that had not run yet', async () => {
    // Otherwise a charger approved and then refused would be quietly
    // configured the next time it connected.
    const app = await apiWith(false)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    expect(row()?.needsOnboarding).toBe(false)
    await app.close()
  })

  it('can be sent twice', async () => {
    const app = await apiWith(true)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    const again = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    expect(again.statusCode).toBe(200)
    await app.close()
  })

  it('can be undone by approving again', async () => {
    const app = await apiWith(true)
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(row()?.needsOnboarding).toBe(true)
    await app.close()
  })

  it('answers 404 for a charger we do not have', async () => {
    const app = await apiWith(true)
    expect((await app.inject({ method: 'POST', url: '/api/chargers/CS-9/reject' })).statusCode)
      .toBe(404)
    await app.close()
  })

  it('never returns the credential hash', async () => {
    const app = await apiWith(true)
    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    expect(response.json().charger).not.toHaveProperty('authKeyHash')
    await app.close()
  })
})
