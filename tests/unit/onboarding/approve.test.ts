import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo } from '../../../apps/server/src/db/repo/index.js'
import { approveCharger, rejectCharger } from '../../../apps/server/src/onboarding/approve.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
})

afterEach(() => {
  opened.close()
})

const row = () => chargerRepo.findChargerById(opened.db, chargerId)

describe('approving a charger', () => {
  it('marks it as wanting onboarding', () => {
    approveCharger({ db: opened.db }, 'CS-1')
    expect(row()?.needsOnboarding).toBe(true)
  })

  it('does not call it Accepted on its own', () => {
    // A charger has to be configured before it is told it was accepted:
    // Accepted is the answer that makes it stop asking.
    approveCharger({ db: opened.db }, 'CS-1')
    expect(row()?.registrationStatus).toBe('Pending')
    expect(row()?.onboardedAt).toBeNull()
  })

  it('starts an onboarding run for the charger it approved', () => {
    const started: number[] = []
    const result = approveCharger({ db: opened.db, onboardNow: id => {
      started.push(id)
      return true
    } }, 'CS-1')
    expect(started).toEqual([chargerId])
    expect(result?.onboardingStarted).toBe(true)
  })

  it('reports no run when the charger is not connected', () => {
    const result = approveCharger({ db: opened.db, onboardNow: () => false }, 'CS-1')
    expect(result?.onboardingStarted).toBe(false)
    // Not an error, and not lost: the next boot picks the work up.
    expect(row()?.needsOnboarding).toBe(true)
  })

  it('reports no run when nothing can start one', () => {
    const result = approveCharger({ db: opened.db }, 'CS-1')
    expect(result?.onboardingStarted).toBe(false)
  })

  it('marks the charger before trying to onboard it', () => {
    // The flag is what a reconnect reads. Setting it after the run would lose
    // the intention if the process died mid-run.
    let seen: boolean | undefined
    approveCharger({ db: opened.db, onboardNow: () => {
      seen = row()?.needsOnboarding
      return true
    } }, 'CS-1')
    expect(seen).toBe(true)
  })

  it('returns what the onboarding run left behind, not the row before it', () => {
    const result = approveCharger({ db: opened.db, onboardNow: id => {
      chargerRepo.updateCharger(opened.db, id, {
        registrationStatus: 'Accepted',
        needsOnboarding: false,
      })
      return true
    } }, 'CS-1')
    expect(result?.charger).toMatchObject({
      registrationStatus: 'Accepted',
      needsOnboarding: false,
    })
  })

  it('returns a record without the credential hash', () => {
    const result = approveCharger({ db: opened.db }, 'CS-1')
    expect(result?.charger).not.toHaveProperty('authKeyHash')
    expect(result?.charger.identity).toBe('CS-1')
  })

  it('says nothing happened when there is no such charger', () => {
    const started: number[] = []
    const result = approveCharger(
      { db: opened.db, onboardNow: id => (started.push(id), true) },
      'CS-2'
    )
    expect(result).toBeUndefined()
    expect(started).toEqual([])
  })

  it('matches the identity exactly, as OCPP identities are case-sensitive', () => {
    expect(approveCharger({ db: opened.db }, 'cs-1')).toBeUndefined()
    expect(row()?.needsOnboarding).toBe(false)
  })

  it('re-approves a charger that was refused', () => {
    rejectCharger({ db: opened.db }, 'CS-1')
    approveCharger({ db: opened.db }, 'CS-1')
    expect(row()?.needsOnboarding).toBe(true)
  })

  it('touches only the charger named', () => {
    const other = seedCharger(opened, { identity: 'CS-2' }).id
    approveCharger({ db: opened.db }, 'CS-1')
    expect(chargerRepo.findChargerById(opened.db, other)?.needsOnboarding).toBe(false)
  })
})

describe('refusing a charger', () => {
  it('takes effect at once', () => {
    // Unlike approval: there is nothing to configure, and the charger learns
    // of it when it next asks.
    const record = rejectCharger({ db: opened.db }, 'CS-1')
    expect(record?.registrationStatus).toBe('Rejected')
    expect(row()?.registrationStatus).toBe('Rejected')
  })

  it('clears any approval that had not run yet', () => {
    // Otherwise a charger approved and then refused would be quietly
    // configured the next time it connected.
    approveCharger({ db: opened.db }, 'CS-1')
    rejectCharger({ db: opened.db }, 'CS-1')
    expect(row()?.needsOnboarding).toBe(false)
  })

  it('starts no onboarding run', () => {
    const started: number[] = []
    rejectCharger({ db: opened.db, onboardNow: id => (started.push(id), true) }, 'CS-1')
    expect(started).toEqual([])
  })

  it('returns a record without the credential hash', () => {
    expect(rejectCharger({ db: opened.db }, 'CS-1')).not.toHaveProperty('authKeyHash')
  })

  it('says nothing happened when there is no such charger', () => {
    expect(rejectCharger({ db: opened.db }, 'CS-2')).toBeUndefined()
  })

  it('matches the identity exactly', () => {
    expect(rejectCharger({ db: opened.db }, 'CS-1 ')).toBeUndefined()
    expect(row()?.registrationStatus).toBe('Pending')
  })

  it('leaves an already-onboarded charger\'s history alone', () => {
    chargerRepo.updateCharger(opened.db, chargerId, {
      registrationStatus: 'Accepted',
      onboardedAt: '2026-12-01T00:00:00.000Z',
    })
    const record = rejectCharger({ db: opened.db }, 'CS-1')
    expect(record?.registrationStatus).toBe('Rejected')
    expect(record?.onboardedAt).toBe('2026-12-01T00:00:00.000Z')
  })

  it('touches only the charger named', () => {
    const other = seedCharger(opened, { identity: 'CS-2' }).id
    rejectCharger({ db: opened.db }, 'CS-1')
    expect(chargerRepo.findChargerById(opened.db, other)?.registrationStatus).toBe('Pending')
  })
})
