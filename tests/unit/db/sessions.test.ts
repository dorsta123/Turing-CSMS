import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import * as chargerRepo from '../../../apps/server/src/db/repo/chargers.js'
import * as sessionRepo from '../../../apps/server/src/db/repo/sessions.js'
import * as meterValueRepo from '../../../apps/server/src/db/repo/meter-values.js'
import * as transactionRepo from '../../../apps/server/src/db/repo/transactions.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number

const STARTED_AT = new Date('2026-12-24T08:00:00.000Z')
const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
})

afterEach(() => {
  opened.close()
})

const start = (connectorId = 1, startedAt = STARTED_AT): number =>
  transactionRepo.startTransaction(opened.db, {
    chargerId,
    connectorId,
    idTag: 'TAG-A',
    meterStart: 1_200,
    startedAt,
    receivedAt: RECEIVED_AT,
  })

describe('the sessions an operator can see right now', () => {
  it('names the charger, not just its row id', () => {
    const id = start()

    const [session] = sessionRepo.listActiveSessions(opened.db)

    expect(session).toMatchObject({
      ocppTransactionId: id,
      chargerId,
      chargerIdentity: 'CS-1',
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_200,
      // Announced, not yet proven: the open list carries both, and the status
      // is how they are told apart.
      status: 'Starting',
    })
  })
})

const sample = (
  ocppTransactionId: number,
  minutesAfterStart: number,
  energyWh: number,
  powerW: number
) =>
  [
    {
      identity: 'CS-1',
      ocppTransactionId,
      connectorId: 1,
      sampledAt: new Date(STARTED_AT.getTime() + minutesAfterStart * 60_000),
      receivedAt: RECEIVED_AT,
      measurand: 'Energy.Active.Import.Register',
      phase: null,
      unit: 'Wh',
      context: null,
      location: null,
      value: energyWh,
    },
    {
      identity: 'CS-1',
      ocppTransactionId,
      connectorId: 1,
      sampledAt: new Date(STARTED_AT.getTime() + minutesAfterStart * 60_000),
      receivedAt: RECEIVED_AT,
      measurand: 'Power.Active.Import',
      phase: null,
      unit: 'W',
      context: null,
      location: null,
      value: powerW,
    },
  ] as const

describe('the latest reading on a session', () => {
  it('is null before the charger has sent any', () => {
    start()
    expect(sessionRepo.listActiveSessions(opened.db)[0]).toMatchObject({
      latestEnergyWh: null,
      latestPowerW: null,
    })
  })

  it('is the newest by the charger\u2019s clock, not the last one written', () => {
    const id = start()
    // Written out of order on purpose: a charger that buffered readings while
    // offline flushes them after readings it took later.
    meterValueRepo.insertReadings(opened.db, chargerId, [...sample(id, 60, 25_600, 7_400)])
    meterValueRepo.insertReadings(opened.db, chargerId, [...sample(id, 15, 9_200, 7_100)])

    expect(sessionRepo.listActiveSessions(opened.db)[0]).toMatchObject({
      latestEnergyWh: 25_600,
      latestPowerW: 7_400,
    })
  })
})

describe('a session that has finished', () => {
  it('is no longer one an operator can see as live', () => {
    const id = start()
    transactionRepo.completeTransaction(opened.db, {
      ocppTransactionId: id,
      meterStop: 42_100,
      stoppedAt: new Date('2026-12-24T09:30:00.000Z'),
      receivedAt: RECEIVED_AT,
      stopReason: 'Local',
      energyWh: 40_900,
    })

    expect(sessionRepo.listActiveSessions(opened.db)).toEqual([])
  })
})

describe('the history of sessions', () => {
  it('includes the finished and the orphaned, newest first', () => {
    const older = start(1, new Date('2026-12-24T06:00:00.000Z'))
    transactionRepo.completeTransaction(opened.db, {
      ocppTransactionId: older,
      meterStop: 5_000,
      stoppedAt: new Date('2026-12-24T07:00:00.000Z'),
      receivedAt: RECEIVED_AT,
      stopReason: 'Local',
      energyWh: 3_800,
    })
    const newer = start(2, new Date('2026-12-24T10:00:00.000Z'))

    expect(
      sessionRepo.listSessions(opened.db, { limit: 50 }).map(s => s.ocppTransactionId)
    ).toEqual([newer, older])
  })

  it('hands back no more than asked for', () => {
    start(1, new Date('2026-12-24T06:00:00.000Z'))
    start(2, new Date('2026-12-24T07:00:00.000Z'))

    expect(sessionRepo.listSessions(opened.db, { limit: 1 })).toHaveLength(1)
  })

  it('keeps an orphan visible, though it has no start time to sort by', () => {
    const orphan = transactionRepo.recordOrphanedStop(opened.db, {
      chargerId,
      ocppTransactionId: 9_999,
      meterStop: 7_400,
      stoppedAt: new Date('2026-12-24T09:45:00.000Z'),
      receivedAt: RECEIVED_AT,
      stopReason: 'PowerLoss',
      idTag: null,
    })

    const found = sessionRepo
      .listSessions(opened.db, { limit: 50 })
      .find(s => s.ocppTransactionId === orphan)
    expect(found).toMatchObject({ status: 'Orphaned', startedAt: null, energyWh: null })
  })
})

describe('one session on its own', () => {
  it('is found by the id the charger quotes', () => {
    const id = start()
    expect(sessionRepo.findSession(opened.db, id)).toMatchObject({ ocppTransactionId: id })
  })

  it('is absent rather than empty when there is no such transaction', () => {
    expect(sessionRepo.findSession(opened.db, 4_242)).toBeNull()
  })
})

/**
 * Whether we are still watching a session is a different fact from what the
 * session is doing, and both belong on the row.
 *
 * A charge continues while its charger is offline — §6.2 has the charge point
 * buffering readings and flushing them on reconnect — so the status is not
 * wrong. What is wrong is reading `Active` as "charging now" when we last heard
 * from the charger eleven minutes ago. An agent reporting on a fleet needs to
 * be able to say "charging, last confirmed at 19:25" rather than "charging".
 */
describe('whether a session is still being watched', () => {
  it('carries the connection state of the charger it is on', () => {
    const id = start()
    chargerRepo.updateCharger(opened.db, chargerId, {
      connectionStatus: 'Offline',
      lastSeenAt: '2026-12-24T19:25:36.000Z',
    })

    const [session] = sessionRepo.listActiveSessions(opened.db)

    expect(session).toMatchObject({
      ocppTransactionId: id,
      chargerConnectionStatus: 'Offline',
      chargerLastSeenAt: '2026-12-24T19:25:36.000Z',
    })
  })

  it('says so when the charger is still on the line', () => {
    start()
    chargerRepo.updateCharger(opened.db, chargerId, { connectionStatus: 'Online' })

    const [session] = sessionRepo.listActiveSessions(opened.db)

    expect(session?.chargerConnectionStatus).toBe('Online')
  })
})
