import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import * as meterValueRepo from '../../../apps/server/src/db/repo/meter-values.js'
import type { SampledReading } from '../../../apps/server/src/ocpp/handler-meter-values.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number

const SAMPLED_AT = new Date('2026-12-24T08:30:00.000Z')
const RECEIVED_AT = new Date('2026-12-24T12:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened).id
})

afterEach(() => {
  opened.close()
})

/** A transaction row, written directly: its repository is another slice. */
const seedTransaction = (ocppTransactionId: number): void => {
  opened.sqlite
    .prepare(
      `insert into transactions (ocpp_transaction_id, charger_id, status, created_at)
       values (?, ?, 'Active', '2026-12-24T08:00:00.000Z')`
    )
    .run(ocppTransactionId, chargerId)
}

const reading = (overrides: Partial<SampledReading> = {}): SampledReading => ({
  identity: 'CS-1',
  ocppTransactionId: null,
  connectorId: 1,
  sampledAt: SAMPLED_AT,
  receivedAt: RECEIVED_AT,
  measurand: 'Energy.Active.Import.Register',
  phase: null,
  unit: 'Wh',
  context: 'Sample.Periodic',
  location: null,
  value: 51_200,
  ...overrides,
})

const countRows = (): number =>
  (opened.sqlite.prepare('select count(*) as n from meter_values').get() as { n: number }).n

describe('storing readings', () => {
  it('writes one row per reading', () => {
    meterValueRepo.insertReadings(opened.db, chargerId, [
      reading(),
      reading({ measurand: 'Power.Active.Import', unit: 'W', value: 7360.5 }),
    ])
    expect(countRows()).toBe(2)
  })

  it('keeps the charger\u2019s sample time and our receipt time apart', () => {
    meterValueRepo.insertReadings(opened.db, chargerId, [reading()])

    const row = opened.sqlite
      .prepare('select sampled_at, received_at from meter_values')
      .get() as { sampled_at: string; received_at: string }
    expect(row.sampled_at).toBe('2026-12-24T08:30:00.000Z')
    expect(row.received_at).toBe('2026-12-24T12:00:00.000Z')
  })

  it('attaches a reading to a transaction we know', () => {
    seedTransaction(412)
    meterValueRepo.insertReadings(opened.db, chargerId, [reading({ ocppTransactionId: 412 })])

    const row = opened.sqlite
      .prepare('select ocpp_transaction_id from meter_values')
      .get() as { ocpp_transaction_id: number | null }
    expect(row.ocpp_transaction_id).toBe(412)
  })

  it('stores a reading for a transaction we never issued, unattached', () => {
    // The foreign key would refuse this outright. A measurement we were given
    // is worth keeping even when we cannot say which session it belonged to.
    meterValueRepo.insertReadings(opened.db, chargerId, [reading({ ocppTransactionId: 9_999 })])

    expect(countRows()).toBe(1)
    const row = opened.sqlite
      .prepare('select ocpp_transaction_id from meter_values')
      .get() as { ocpp_transaction_id: number | null }
    expect(row.ocpp_transaction_id).toBeNull()
  })

  it('writes nothing, and does not fail, for an empty batch', () => {
    expect(() => meterValueRepo.insertReadings(opened.db, chargerId, [])).not.toThrow()
    expect(countRows()).toBe(0)
  })
})

describe('reading back through the meter_readings view', () => {
  it('pivots energy and power onto one row per sample time', () => {
    seedTransaction(412)
    meterValueRepo.insertReadings(opened.db, chargerId, [
      reading({ ocppTransactionId: 412 }),
      reading({
        ocppTransactionId: 412,
        measurand: 'Power.Active.Import',
        unit: 'W',
        value: 7360.5,
      }),
    ])

    const readings = meterValueRepo.listReadings(opened.db, 412)
    expect(readings).toEqual([
      { sampledAt: '2026-12-24T08:30:00.000Z', energyWh: 51_200, powerW: 7360.5 },
    ])
  })

  it('returns samples in time order', () => {
    seedTransaction(412)
    meterValueRepo.insertReadings(opened.db, chargerId, [
      reading({
        ocppTransactionId: 412,
        sampledAt: new Date('2026-12-24T08:31:00.000Z'),
        value: 51_300,
      }),
      reading({ ocppTransactionId: 412 }),
    ])

    expect(meterValueRepo.listReadings(opened.db, 412).map(r => r.energyWh)).toEqual([
      51_200, 51_300,
    ])
  })

  it('leaves a measurand the charger never sent as null rather than zero', () => {
    seedTransaction(412)
    meterValueRepo.insertReadings(opened.db, chargerId, [reading({ ocppTransactionId: 412 })])

    expect(meterValueRepo.listReadings(opened.db, 412)[0]?.powerW).toBeNull()
  })

  it('is empty for a transaction with no readings', () => {
    seedTransaction(500)
    expect(meterValueRepo.listReadings(opened.db, 500)).toEqual([])
  })
})

describe('the port the handler is given', () => {
  it('resolves the charger from the identity the frame arrived on', () => {
    meterValueRepo.readingsPort(opened.db).recordReadings([reading()])
    expect(countRows()).toBe(1)

    const row = opened.sqlite
      .prepare('select charger_id from meter_values')
      .get() as { charger_id: number }
    expect(row.charger_id).toBe(chargerId)
  })

  it('drops readings from a charger we have no row for, rather than failing', () => {
    // Nothing can be stored without a charger: the column is NOT NULL and the
    // key is enforced. A charger we have never heard of cannot reach a handler
    // at all — the socket is authenticated first — so this is a belt-and-braces
    // path, and it must not take down the frame it arrived on.
    expect(() =>
      meterValueRepo
        .readingsPort(opened.db)
        .recordReadings([reading({ identity: 'NEVER-SEEN' })])
    ).not.toThrow()
    expect(countRows()).toBe(0)
  })
})
