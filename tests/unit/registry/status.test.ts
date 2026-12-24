import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import {
  chargerRepo,
  connectorRepo,
  transactionRepo,
} from '../../../apps/server/src/db/repo/index.js'
import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import { MessageType } from '../../../apps/server/src/ocpp/frames.js'
import type { HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'
import {
  EARLIEST_PLAUSIBLE,
  type Skew,
  SKEW_THRESHOLD_MS,
} from '../../../apps/server/src/registry/clock-skew.js'
import { registryHandlers } from '../../../apps/server/src/registry/handlers.js'
import type { ConnectorMismatch } from '../../../apps/server/src/registry/status.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let skews: Skew[]
let mismatches: ConnectorMismatch[]

const NOW = new Date('2026-12-12T12:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1', connectorCount: 2 }).id
  skews = []
  mismatches = []
})

afterEach(() => {
  opened.close()
})

const handlers = (): HandlerTable =>
  registryHandlers({
    db: opened.db,
    now: () => NOW,
    onSkew: skew => skews.push(skew),
    onMismatch: mismatch => mismatches.push(mismatch),
  })

const report = async (payload: Record<string, unknown>, table: HandlerTable = handlers()) => {
  const reply = await dispatchFrame(
    { type: MessageType.Call, id: 'm1', action: 'StatusNotification', payload },
    table,
    { identity: 'CS-1', connection: { chargerId } as never, receivedAt: NOW }
  )
  return reply
}

const AVAILABLE = { connectorId: 1, errorCode: 'NoError', status: 'Available' }

describe('recording a status change', () => {
  it('acknowledges with an empty payload', async () => {
    const reply = await report(AVAILABLE)
    expect(reply).toMatchObject({ type: MessageType.CallResult, payload: {} })
  })

  it('writes the status to the connector row', async () => {
    await report({ connectorId: 2, errorCode: 'GroundFailure', status: 'Faulted' })
    expect(connectorRepo.findConnector(opened.db, chargerId, 2)).toMatchObject({
      status: 'Faulted',
      errorCode: 'GroundFailure',
    })
  })

  it('records the optional fields a charger may add', async () => {
    await report({
      ...AVAILABLE,
      status: 'Faulted',
      errorCode: 'OtherError',
      info: 'contactor stuck',
      vendorId: 'siemens',
      vendorErrorCode: 'E42',
    })
    const row = opened.sqlite
      .prepare('select info, vendor_id, vendor_error_code from connectors where connector_number = 1')
      .get() as { info: string, vendor_id: string, vendor_error_code: string }
    expect(row).toEqual({ info: 'contactor stuck', vendor_id: 'siemens', vendor_error_code: 'E42' })
  })

  it('handles connector 0, which is the charge point itself', async () => {
    await report({ ...AVAILABLE, connectorId: 0, status: 'Unavailable' })
    expect(connectorRepo.findConnector(opened.db, chargerId, 0)?.status).toBe('Unavailable')
  })

  it('keeps the latest status rather than accumulating rows', async () => {
    for (const status of ['Preparing', 'Charging', 'Finishing']) {
      await report({ ...AVAILABLE, status })
    }
    expect(connectorRepo.listConnectors(opened.db, chargerId)).toHaveLength(3)
    expect(connectorRepo.findConnector(opened.db, chargerId, 1)?.status).toBe('Finishing')
  })
})

describe('whose clock an event is dated by', () => {
  it('uses the charger\'s timestamp as the event time', async () => {
    // A charger flushing an offline buffer sends the original timestamps.
    // Dating those by receipt time would misdate the whole backlog (§6.2).
    await report({ ...AVAILABLE, timestamp: '2026-12-12T06:30:00.000Z' })
    expect(connectorRepo.findConnector(opened.db, chargerId, 1)).toMatchObject({
      reportedAt: '2026-12-12T06:30:00.000Z',
      receivedAt: '2026-12-12T12:00:00.000Z',
    })
  })

  it('uses our own time when the charger sent none', async () => {
    // The field is optional in the schema, and its absence means "now" — the
    // one case where receipt time really is the event time.
    await report(AVAILABLE)
    expect(connectorRepo.findConnector(opened.db, chargerId, 1)).toMatchObject({
      reportedAt: '2026-12-12T12:00:00.000Z',
      receivedAt: '2026-12-12T12:00:00.000Z',
    })
  })

  it('refuses a timestamp from a clock that was never set', async () => {
    // 1970 is not an event time, it is a charger that has never had a clock.
    await report({ ...AVAILABLE, timestamp: '1970-01-01T00:00:00.000Z' })
    expect(connectorRepo.findConnector(opened.db, chargerId, 1)?.reportedAt).toBe(
      '2026-12-12T12:00:00.000Z'
    )
    expect(new Date(EARLIEST_PLAUSIBLE).getUTCFullYear()).toBe(2010)
  })

  it('refuses a timestamp far in the future', async () => {
    await report({ ...AVAILABLE, timestamp: '2099-01-01T00:00:00.000Z' })
    expect(connectorRepo.findConnector(opened.db, chargerId, 1)?.reportedAt).toBe(
      '2026-12-12T12:00:00.000Z'
    )
  })

  it('accepts a timestamp slightly ahead of ours', async () => {
    // Clocks differ by seconds all the time; that is not a broken clock.
    await report({ ...AVAILABLE, timestamp: '2026-12-12T12:00:30.000Z' })
    expect(connectorRepo.findConnector(opened.db, chargerId, 1)?.reportedAt).toBe(
      '2026-12-12T12:00:30.000Z'
    )
  })
})

describe('noticing a wrong clock', () => {
  it('says nothing about a clock that is close enough', async () => {
    await report({ ...AVAILABLE, timestamp: '2026-12-12T12:01:00.000Z' })
    expect(skews).toHaveLength(0)
  })

  it('reports a charger running behind', async () => {
    await report({ ...AVAILABLE, timestamp: '2026-12-12T11:00:00.000Z' })
    expect(skews).toHaveLength(1)
    expect(skews[0]).toMatchObject({ identity: 'CS-1', action: 'StatusNotification' })
    expect(skews[0]?.skewMs).toBe(-3_600_000)
  })

  it('reports a charger running ahead, with the sign that says so', async () => {
    await report({ ...AVAILABLE, timestamp: '2026-12-12T12:10:00.000Z' })
    expect(skews[0]?.skewMs).toBeGreaterThan(0)
  })

  it('says nothing when the charger sent no timestamp at all', async () => {
    // Our own time cannot be skewed from itself.
    await report(AVAILABLE)
    expect(skews).toHaveLength(0)
  })

  it('says nothing about a timestamp it already refused', async () => {
    // A 1970 timestamp is replaced by ours before the comparison, so there is
    // no skew left to report and no point shouting about it twice.
    await report({ ...AVAILABLE, timestamp: '1970-01-01T00:00:00.000Z' })
    expect(skews).toHaveLength(0)
  })

  it('draws the line at five minutes', async () => {
    expect(SKEW_THRESHOLD_MS).toBe(300_000)
    const justInside = new Date(NOW.getTime() - SKEW_THRESHOLD_MS + 1000).toISOString()
    const justOutside = new Date(NOW.getTime() - SKEW_THRESHOLD_MS - 1000).toISOString()
    await report({ ...AVAILABLE, timestamp: justInside })
    expect(skews).toHaveLength(0)
    await report({ ...AVAILABLE, timestamp: justOutside })
    expect(skews).toHaveLength(1)
  })
})

describe('a connector the operator never entered', () => {
  it('is recorded anyway', async () => {
    // The charger knows how many sockets it has. The form was a guess.
    await report({ ...AVAILABLE, connectorId: 5 })
    expect(connectorRepo.findConnector(opened.db, chargerId, 5)?.status).toBe('Available')
  })

  it('raises the expected count to match', async () => {
    await report({ ...AVAILABLE, connectorId: 5 })
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.connectorCount).toBe(5)
  })

  it('is reported, with both numbers', async () => {
    await report({ ...AVAILABLE, connectorId: 5 })
    expect(mismatches).toEqual([{ chargerId, identity: 'CS-1', expected: 2, reported: 5 }])
  })

  it('is not reported for a connector we already knew about', async () => {
    await report({ ...AVAILABLE, connectorId: 2 })
    await report({ ...AVAILABLE, connectorId: 0 })
    expect(mismatches).toHaveLength(0)
  })

  it('is reported once, not on every later report', async () => {
    await report({ ...AVAILABLE, connectorId: 5 })
    await report({ ...AVAILABLE, connectorId: 5, status: 'Charging' })
    expect(mismatches).toHaveLength(1)
  })

  it('does not lower the count when a lower connector reports', async () => {
    await report({ ...AVAILABLE, connectorId: 5 })
    await report({ ...AVAILABLE, connectorId: 1 })
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.connectorCount).toBe(5)
  })
})

/**
 * `Charging` on a connector is the fastest proof a charge is real.
 *
 * It is an event rather than a sample, so it lands within a second or two of
 * the contactor closing, where a MeterValues waits out the charger's own
 * interval. That is why the session a charge point merely announced is
 * promoted here and not only by a reading.
 */
describe('a connector that reports it is charging', () => {
  const announce = (connectorId = 1) =>
    transactionRepo.startTransaction(opened.db, {
      chargerId,
      connectorId,
      idTag: 'TAG-A',
      meterStart: 1_000,
      startedAt: NOW,
      receivedAt: NOW,
    })

  it('promotes the session that connector announced', async () => {
    const id = announce(1)

    await report({ connectorId: 1, errorCode: 'NoError', status: 'Charging' })

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Active')
  })

  it('leaves a session on another connector alone', async () => {
    const id = announce(2)

    await report({ connectorId: 1, errorCode: 'NoError', status: 'Charging' })

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
  })

  /**
   * `Preparing` is a cable in a socket, not current flowing. Promoting on it
   * would restore the very claim this split exists to stop making.
   */
  it('does not promote on a status that is not charging', async () => {
    const id = announce(1)

    await report({ connectorId: 1, errorCode: 'NoError', status: 'Preparing' })

    expect(transactionRepo.findByOcppId(opened.db, id)?.status).toBe('Starting')
  })
})
