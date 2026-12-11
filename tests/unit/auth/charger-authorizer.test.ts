import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { chargerAuthorizer } from '../../../apps/server/src/auth/charger-authorizer.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, connectorRepo, settingsRepo } from '../../../apps/server/src/db/repo/index.js'
import { freshDb, seedCharger, TEST_AUTH_KEY } from '../../helpers/db.js'

let opened: OpenDatabase

beforeEach(() => {
  opened = freshDb()
})

afterEach(() => {
  opened.close()
})

const basic = (user: string, password: string): string =>
  `Basic ${Buffer.from(`${user}:${password}`).toString('base64')}`

const authorize = (identity: string, authorization: string | undefined) =>
  chargerAuthorizer({ db: opened.db })({ identity, authorization })

describe('a charger we know', () => {
  beforeEach(() => {
    seedCharger(opened, { identity: 'CS-1' })
  })

  it('is let in with the right password', async () => {
    const decision = await authorize('CS-1', basic('CS-1', TEST_AUTH_KEY))
    expect(decision.ok).toBe(true)
  })

  it('is told which row it authenticated as', async () => {
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-1')
    const decision = await authorize('CS-1', basic('CS-1', TEST_AUTH_KEY))
    expect(decision).toEqual({ ok: true, chargerId: row?.id })
  })

  it('is refused with the wrong password', async () => {
    const decision = await authorize('CS-1', basic('CS-1', 'wrong'))
    expect(decision).toMatchObject({ ok: false, status: 401 })
  })

  it('is refused with no credentials at all', async () => {
    expect(await authorize('CS-1', undefined)).toMatchObject({ ok: false, status: 401 })
  })

  it('is refused when the username is not the identity in the URL', async () => {
    // Without this check, one charger's credentials would open a session as
    // any identity at all.
    seedCharger(opened, { identity: 'CS-2' })
    const decision = await authorize('CS-2', basic('CS-1', TEST_AUTH_KEY))
    expect(decision).toMatchObject({ ok: false, status: 401 })
  })

  it('is refused when the identity differs only in case', async () => {
    expect(await authorize('cs-1', basic('cs-1', TEST_AUTH_KEY))).toMatchObject({ ok: false })
  })

  it('is let in whatever its registration status', async () => {
    // A Rejected charger must still be able to connect: answering its
    // BootNotification is the only way to tell it that it is rejected.
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-1')
    for (const registrationStatus of ['Pending', 'Accepted', 'Rejected'] as const) {
      chargerRepo.updateCharger(opened.db, row?.id ?? 0, { registrationStatus })
      expect((await authorize('CS-1', basic('CS-1', TEST_AUTH_KEY))).ok).toBe(true)
    }
  })

  it('gives the same reason however it failed', async () => {
    // Distinguishing "no such charger" from "wrong password" tells a caller
    // which identities exist, and a charger cannot act on the difference.
    const wrongPassword = await authorize('CS-1', basic('CS-1', 'wrong'))
    const noSuchCharger = await authorize('CS-NOPE', basic('CS-NOPE', 'wrong'))
    expect(wrongPassword).toEqual(noSuchCharger)
  })
})

describe('a charger we were never told about', () => {
  it('is refused by default', async () => {
    expect(await authorize('CS-GHOST', basic('CS-GHOST', 'anything'))).toMatchObject({
      ok: false,
      status: 401,
    })
  })

  it('leaves no row behind when refused', async () => {
    await authorize('CS-GHOST', basic('CS-GHOST', 'anything'))
    expect(chargerRepo.countChargers(opened.db)).toBe(0)
  })

  it('is adopted when the operator has asked for that', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    const decision = await authorize('CS-LAB', basic('CS-LAB', 'its-own-password'))
    expect(decision.ok).toBe(true)
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-LAB')).toBeDefined()
  })

  it('is adopted Pending, so nothing is configured without a human', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    await authorize('CS-LAB', basic('CS-LAB', 'pw'))
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-LAB')).toMatchObject({
      registrationStatus: 'Pending',
      connectionStatus: 'NeverSeen',
    })
  })

  it('gets its connector rows like any other charger', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    await authorize('CS-LAB', basic('CS-LAB', 'pw'))
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-LAB')
    expect(connectorRepo.listConnectors(opened.db, row?.id ?? 0).map(c => c.connectorNumber)).toEqual(
      [0, 1]
    )
  })

  it('keeps the password it chose, so it can reconnect', async () => {
    // There is no operator in the loop to have issued one, so adoption is
    // trust-on-first-use. The second connection must still be checked.
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    await authorize('CS-LAB', basic('CS-LAB', 'chosen'))
    expect((await authorize('CS-LAB', basic('CS-LAB', 'chosen'))).ok).toBe(true)
    expect((await authorize('CS-LAB', basic('CS-LAB', 'different'))).ok).toBe(false)
  })

  it('does not store the password it chose in the clear', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    await authorize('CS-LAB', basic('CS-LAB', 'chosen'))
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-LAB')
    expect(row?.authKeyHash).not.toContain('chosen')
    expect(row?.authKeyHash.startsWith('scrypt$')).toBe(true)
  })

  it('is not adopted without credentials even when adoption is on', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    expect(await authorize('CS-LAB', undefined)).toMatchObject({ ok: false })
    expect(chargerRepo.countChargers(opened.db)).toBe(0)
  })

  it('is not adopted under a username that is not its identity', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    expect(await authorize('CS-LAB', basic('someone-else', 'pw'))).toMatchObject({ ok: false })
    expect(chargerRepo.countChargers(opened.db)).toBe(0)
  })

  it('is adopted with the connector count the server was configured with', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    const authorizer = chargerAuthorizer({ db: opened.db, adoptedConnectorCount: 4 })
    await authorizer({ identity: 'CS-LAB', authorization: basic('CS-LAB', 'pw') })
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-LAB')
    expect(row?.connectorCount).toBe(4)
    expect(connectorRepo.listConnectors(opened.db, row?.id ?? 0)).toHaveLength(5)
  })
})

describe('what a refusal costs', () => {
  it('spends scrypt time on an unknown identity too', async () => {
    // An identity that answers instantly and one that takes milliseconds is a
    // charger-enumeration oracle for anyone who can reach the port.
    seedCharger(opened, { identity: 'CS-KNOWN' })

    const time = async (identity: string): Promise<number> => {
      const started = process.hrtime.bigint()
      await authorize(identity, basic(identity, 'wrong-password'))
      return Number(process.hrtime.bigint() - started) / 1e6
    }

    // Warm up, so neither measurement pays for first-call overhead.
    await time('CS-KNOWN')
    await time('CS-UNKNOWN')

    const known = await time('CS-KNOWN')
    const unknown = await time('CS-UNKNOWN')

    // A decoy hash means both do one scrypt derivation. Without it the
    // unknown path would be orders of magnitude faster, so an order of
    // magnitude is the bar — tight enough to catch its removal, loose enough
    // not to depend on a quiet machine.
    expect(unknown).toBeGreaterThan(known / 10)
  })
})
