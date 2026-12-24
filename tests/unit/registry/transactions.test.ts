import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { commandRepo, idTagRepo, transactionRepo } from '../../../apps/server/src/db/repo/index.js'
import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import { type CallResultFrame, MessageType } from '../../../apps/server/src/ocpp/frames.js'
import type { HandlerContext, HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'
import { registryHandlers } from '../../../apps/server/src/registry/handlers.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let handlers: HandlerTable

/** Our clock. The charger's own times are deliberately earlier throughout. */
const NOW = new Date('2026-12-24T12:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1', connectorCount: 2 }).id
  handlers = registryHandlers({ db: opened.db, now: () => NOW })
})

afterEach(() => {
  opened.close()
})

const send = async (
  action: string,
  payload: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  const context = {
    identity: 'CS-1',
    connection: { identity: 'CS-1' },
    receivedAt: NOW,
  } as unknown as HandlerContext

  const reply = await dispatchFrame(
    { type: MessageType.Call, id: 'm1', action, payload },
    handlers,
    context
  )
  expect(reply?.type, `expected ${action} to be answered, got ${JSON.stringify(reply)}`).toBe(
    MessageType.CallResult
  )
  return (reply as CallResultFrame).payload
}

describe('the handler table the registry serves', () => {
  it('answers the four actions Phase 3 adds', () => {
    for (const action of ['Authorize', 'StartTransaction', 'StopTransaction', 'MeterValues']) {
      expect([...handlers.keys()]).toContain(action)
    }
  })
})

describe('a whole charging session, driven as a charger would', () => {
  it('starts, meters and completes with the energy actually measured', async () => {
    idTagRepo.upsertIdTag(opened.db, { idTag: 'TAG-A', status: 'Accepted', label: 'Sahil' })

    const authorized = await send('Authorize', { idTag: 'TAG-A' })
    expect(authorized).toEqual({ idTagInfo: { status: 'Accepted' } })

    const started = await send('StartTransaction', {
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_200,
      timestamp: '2026-12-24T08:30:00.000Z',
    })
    const transactionId = started.transactionId as number
    expect(transactionId).toBeGreaterThan(0)

    await send('MeterValues', {
      connectorId: 1,
      transactionId,
      meterValue: [
        {
          timestamp: '2026-12-24T09:00:00.000Z',
          sampledValue: [
            { value: '25000', measurand: 'Energy.Active.Import.Register', unit: 'Wh' },
          ],
        },
      ],
    })

    await send('StopTransaction', {
      transactionId,
      meterStop: 51_200,
      timestamp: '2026-12-24T09:45:00.000Z',
      reason: 'Local',
      idTag: 'TAG-A',
    })

    const row = transactionRepo.findByOcppId(opened.db, transactionId)
    // 51200 - 1200, as the two readings stand.
    expect(row).toMatchObject({ status: 'Completed', energyWh: 50_000, stopReason: 'Local' })
    expect(row?.startedAt).toBe('2026-12-24T08:30:00.000Z')
    expect(row?.startedReceivedAt).toBe(NOW.toISOString())
  })

  it('refuses a blocked tag but still records the session the charger reports', async () => {
    idTagRepo.upsertIdTag(opened.db, { idTag: 'TAG-B', status: 'Blocked', label: 'lost card' })

    expect(await send('Authorize', { idTag: 'TAG-B' })).toEqual({
      idTagInfo: { status: 'Blocked' },
    })

    const started = await send('StartTransaction', {
      connectorId: 1,
      idTag: 'TAG-B',
      meterStart: 0,
      timestamp: '2026-12-24T08:30:00.000Z',
    })
    expect(started.idTagInfo).toEqual({ status: 'Blocked' })
    expect(started.transactionId).toBeGreaterThan(0)
  })

  it('answers Invalid for a tag that has no row at all', async () => {
    expect(await send('Authorize', { idTag: 'NEVER-SEEN' })).toEqual({
      idTagInfo: { status: 'Invalid' },
    })
  })
})

describe('surviving a restart mid-session', () => {
  it('records a stop for a transaction it never issued, rather than refusing it', async () => {
    const reply = await send('StopTransaction', {
      transactionId: 9_999,
      meterStop: 7_400,
      timestamp: '2026-12-24T09:45:00.000Z',
      reason: 'PowerLoss',
    })
    expect(reply).toEqual({})

    const row = transactionRepo.findByOcppId(opened.db, 9_999)
    expect(row).toMatchObject({
      status: 'Orphaned',
      meterStop: 7_400,
      meterStart: null,
      connectorId: null,
      energyWh: null,
      chargerId,
    })
  })
})

describe('a charger that forgot a session was open', () => {
  it('orphans the stale transaction and opens the new one', async () => {
    const first = (
      await send('StartTransaction', {
        connectorId: 1,
        idTag: 'TAG-A',
        meterStart: 1_000,
        timestamp: '2026-12-24T08:00:00.000Z',
      })
    ).transactionId as number

    const second = (
      await send('StartTransaction', {
        connectorId: 1,
        idTag: 'TAG-A',
        meterStart: 2_000,
        timestamp: '2026-12-24T10:00:00.000Z',
      })
    ).transactionId as number

    expect(second).not.toBe(first)
    // Abandoned rather than Orphaned: the first was only ever announced, and
    // nothing proved it happened. Calling it Orphaned would record a charge we
    // lost track of, when what we have is one that never began.
    expect(transactionRepo.findByOcppId(opened.db, first)?.status).toBe('Abandoned')
    expect(transactionRepo.findByOcppId(opened.db, second)?.status).toBe('Starting')
    expect(transactionRepo.findActiveOnConnector(opened.db, chargerId, 1)).toMatchObject({
      ocppTransactionId: second,
    })
  })
})

describe('a remote stop, from approval to the charge actually ending', () => {
  it('is only Fulfilled once the charger reports the transaction stopped', async () => {
    const started = await send('StartTransaction', {
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_000,
      timestamp: '2026-12-24T08:00:00.000Z',
    })
    const transactionId = started.transactionId as number

    // As the API does: propose, a human approves, the charger answers Accepted.
    const commandId = commandRepo.proposeCommand(opened.db, {
      chargerId,
      action: 'RemoteStopTransaction',
      requestPayload: { transactionId },
      ocppTransactionId: transactionId,
    })
    commandRepo.approveCommand(opened.db, commandId, {})
    commandRepo.resolveCommand(opened.db, commandId, { status: 'Accepted', responsePayload: {} })

    // Accepted is a promise, not a result: the charge is still running.
    expect(commandRepo.findCommand(opened.db, commandId)?.status).toBe('Accepted')
    expect(transactionRepo.findByOcppId(opened.db, transactionId)?.status).toBe('Starting')

    await send('StopTransaction', {
      transactionId,
      meterStop: 9_000,
      timestamp: '2026-12-24T09:00:00.000Z',
      reason: 'Remote',
      idTag: 'TAG-A',
    })

    const command = commandRepo.findCommand(opened.db, commandId)
    expect(command?.status).toBe('Fulfilled')
    expect(command?.fulfilledAt).not.toBeNull()
    expect(transactionRepo.findByOcppId(opened.db, transactionId)?.status).toBe('Completed')
  })
})
