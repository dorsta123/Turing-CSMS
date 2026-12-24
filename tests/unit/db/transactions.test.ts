import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import * as transactionRepo from '../../../apps/server/src/db/repo/transactions.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number

const STARTED_AT = new Date('2026-12-24T08:30:00.000Z')
const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')
const STOPPED_AT = new Date('2026-12-24T09:45:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened).id
})

afterEach(() => {
  opened.close()
})

const start = (connectorId = 1, meterStart = 1_200): number =>
  transactionRepo.startTransaction(opened.db, {
    chargerId,
    connectorId,
    idTag: 'TAG-A',
    meterStart,
    startedAt: STARTED_AT,
    receivedAt: RECEIVED_AT,
  })

describe('opening a transaction', () => {
  it('returns a positive integer the charger can quote back', () => {
    const id = start()
    expect(id).toBeGreaterThan(0)
    expect(Number.isInteger(id)).toBe(true)
  })

  it('stores the charger\u2019s time and ours in separate columns', () => {
    const row = transactionRepo.findByOcppId(opened.db, start())
    expect(row?.startedAt).toBe('2026-12-24T08:30:00.000Z')
    expect(row?.startedReceivedAt).toBe('2026-12-24T12:00:00.000Z')
  })

  /**
   * A StartTransaction is the charge point *announcing* a charge, not evidence
   * of one. §4.8 gives it no frame in which to take the announcement back, so
   * until something proves power is flowing the row says only what we were
   * told. See TRANSACTION_STATUSES.
   */
  it('is Starting, and findable as the live one on its connector', () => {
    const id = start(2)
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
    expect(transactionRepo.findActiveOnConnector(opened.db, chargerId, 2)).toMatchObject({
      ocppTransactionId: id,
      meterStart: 1_200,
    })
  })

  it('does not report a live transaction on a connector that has none', () => {
    start(1)
    expect(transactionRepo.findActiveOnConnector(opened.db, chargerId, 2)).toBeNull()
  })
})

describe('completing a transaction', () => {
  it('records the stop and the energy, and is no longer live', () => {
    const id = start()
    transactionRepo.completeTransaction(opened.db, {
      ocppTransactionId: id,
      meterStop: 51_200,
      stoppedAt: STOPPED_AT,
      receivedAt: RECEIVED_AT,
      stopReason: 'Local',
      energyWh: 50_000,
    })

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row).toMatchObject({
      status: 'Completed',
      meterStop: 51_200,
      energyWh: 50_000,
      stopReason: 'Local',
    })
    expect(row?.stoppedAt).toBe('2026-12-24T09:45:00.000Z')
    expect(transactionRepo.findActiveOnConnector(opened.db, chargerId, 1)).toBeNull()
  })
})

describe('closing a transaction superseded on its connector', () => {
  /**
   * The two endings are different facts, not degrees of one: Abandoned is a
   * charge that never began, Orphaned is one that did and whose end we lost.
   */
  it('abandons one that was never proven', () => {
    const id = start()
    transactionRepo.closeSuperseded(opened.db, id)

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row).toMatchObject({ status: 'Abandoned', meterStop: null, energyWh: null })
    expect(row?.stoppedAt).toBeNull()
  })

  it('orphans a proven one, without inventing an ending for it', () => {
    const id = start()
    // Proven first: only a charge we had evidence of becomes Orphaned when it
    // is superseded. One merely announced becomes Abandoned instead.
    transactionRepo.confirmTransaction(opened.db, id)
    transactionRepo.closeSuperseded(opened.db, id)

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row).toMatchObject({ status: 'Orphaned', meterStop: null, energyWh: null })
    expect(row?.stoppedAt).toBeNull()
  })

  it('records a stop for a transaction we never issued, with the rest unknown', () => {
    const id = transactionRepo.recordOrphanedStop(opened.db, {
      chargerId,
      ocppTransactionId: 9_999,
      meterStop: 7_400,
      stoppedAt: STOPPED_AT,
      receivedAt: RECEIVED_AT,
      stopReason: 'PowerLoss',
      idTag: 'TAG-B',
    })

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row).toMatchObject({
      status: 'Orphaned',
      meterStop: 7_400,
      meterStart: null,
      connectorId: null,
      energyWh: null,
      idTag: 'TAG-B',
    })
    expect(row?.startedAt).toBeNull()
  })
})

describe('a stop that lands for a transaction we had already orphaned', () => {
  it('fills in the ending we were missing, rather than discarding it', () => {
    const id = start(1, 1_000)
    // Proven first: only a charge we had evidence of becomes Orphaned when it
    // is superseded. One merely announced becomes Abandoned instead.
    transactionRepo.confirmTransaction(opened.db, id)
    transactionRepo.closeSuperseded(opened.db, id)

    transactionRepo.recordOrphanedStop(opened.db, {
      chargerId,
      ocppTransactionId: id,
      meterStop: 4_196,
      stoppedAt: STOPPED_AT,
      receivedAt: RECEIVED_AT,
      stopReason: 'Remote',
      idTag: 'TAG-A',
    })

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row?.meterStop).toBe(4_196)
    expect(row?.stoppedAt).toBe('2026-12-24T09:45:00.000Z')
    expect(row?.stopReason).toBe('Remote')
    // 4196 - 1000, both readings the charger reported itself.
    expect(row?.energyWh).toBe(3_196)
  })

  it('leaves a transaction that already has an ending exactly as it was', () => {
    const id = start(1, 1_000)
    // Proven first: only a charge we had evidence of becomes Orphaned when it
    // is superseded. One merely announced becomes Abandoned instead.
    transactionRepo.confirmTransaction(opened.db, id)
    transactionRepo.closeSuperseded(opened.db, id)
    transactionRepo.recordOrphanedStop(opened.db, {
      chargerId,
      ocppTransactionId: id,
      meterStop: 4_196,
      stoppedAt: STOPPED_AT,
      receivedAt: RECEIVED_AT,
      stopReason: 'Remote',
      idTag: 'TAG-A',
    })

    // The charger flushes its buffer again and re-sends the same stop, this
    // time with a reading we must not believe over the one we already have.
    transactionRepo.recordOrphanedStop(opened.db, {
      chargerId,
      ocppTransactionId: id,
      meterStop: 9_999,
      stoppedAt: new Date('2026-12-24T23:59:00.000Z'),
      receivedAt: RECEIVED_AT,
      stopReason: 'EmergencyStop',
      idTag: 'TAG-A',
    })

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row?.meterStop).toBe(4_196)
    expect(row?.stoppedAt).toBe('2026-12-24T09:45:00.000Z')
    expect(row?.stopReason).toBe('Remote')
    expect(row?.energyWh).toBe(3_196)
  })
})

/**
 * A charge can end before any evidence of it reaches us.
 *
 * The stop is proof the session was real — a charge point does not report the
 * end of something that never began — so it completes normally rather than
 * taking the orphan path. Treating it as an orphan would mean recording a
 * session we issued the id for as one we never knew about.
 */
describe('a stop that lands while a session is still only announced', () => {
  it('is recognised as the live transaction it is', () => {
    const id = transactionRepo.startTransaction(opened.db, {
      chargerId,
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_000,
      startedAt: new Date('2026-12-25T08:00:00.000Z'),
      receivedAt: new Date('2026-12-25T08:00:00.000Z'),
    })

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
    expect(transactionRepo.stopPort(opened.db).findActive(id)).toMatchObject({
      ocppTransactionId: id,
      meterStart: 1_000,
    })
  })
})

/**
 * Promotion is what makes `Active` mean something.
 *
 * Only a session still merely announced can be promoted: a stopped one must not
 * reopen because a buffered reading arrived late, and a charge already proven
 * has nothing left to prove.
 */
describe('confirming that a charge is really happening', () => {
  const announce = (connectorId = 1) =>
    transactionRepo.startTransaction(opened.db, {
      chargerId,
      connectorId,
      idTag: 'TAG-A',
      meterStart: 1_000,
      startedAt: new Date('2026-12-25T08:00:00.000Z'),
      receivedAt: new Date('2026-12-25T08:00:00.000Z'),
    })

  it('promotes an announced session to Active', () => {
    const id = announce()
    expect(transactionRepo.confirmTransaction(opened.db, id)).toBe(true)
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Active')
  })

  it('says nothing changed when the session was already proven', () => {
    const id = announce()
    transactionRepo.confirmTransaction(opened.db, id)
    expect(transactionRepo.confirmTransaction(opened.db, id)).toBe(false)
  })

  it('will not reopen a transaction that has already ended', () => {
    const id = announce()
    transactionRepo.completeTransaction(opened.db, {
      ocppTransactionId: id,
      meterStop: 4_000,
      stoppedAt: new Date('2026-12-25T09:00:00.000Z'),
      receivedAt: new Date('2026-12-25T09:00:00.000Z'),
      stopReason: 'Local',
      energyWh: 3_000,
    })

    expect(transactionRepo.confirmTransaction(opened.db, id)).toBe(false)
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Completed')
  })

  it('does nothing for a transaction we do not have', () => {
    expect(transactionRepo.confirmTransaction(opened.db, 999_999)).toBe(false)
  })
})

describe('a stop that lands for a transaction we had abandoned', () => {
  /**
   * Abandoned is a claim that the charge never began. A StopTransaction
   * quoting its id is the charger stating that it did begin, and has now
   * ended — the one frame that can disprove an abandonment. The record has to
   * follow that evidence, or we keep a row reading "never began" alongside the
   * watt-hours it is recorded as having delivered.
   *
   * Orphaned, not Completed: we have both the charger's readings but never
   * watched the charge happen, which is exactly what Orphaned means.
   */
  it('takes the stop as proof it began, and orphans it instead', () => {
    const id = start(1, 1_000)
    // No proof of charging, so supersession abandons rather than orphans it.
    transactionRepo.closeSuperseded(opened.db, id)
    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Abandoned')

    transactionRepo.recordOrphanedStop(opened.db, {
      chargerId,
      ocppTransactionId: id,
      meterStop: 1_211,
      stoppedAt: STOPPED_AT,
      receivedAt: RECEIVED_AT,
      stopReason: null,
      idTag: 'TAG-A',
    })

    const row = transactionRepo.findByOcppId(opened.db, id)
    expect(row?.status).toBe('Orphaned')
    // Both readings are the charger's own, so the energy was measured.
    expect(row?.energyWh).toBe(211)
  })
})
