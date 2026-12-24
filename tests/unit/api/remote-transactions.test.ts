import type { ConnectorStatus } from '@turing/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { commandRepo, connectorRepo, transactionRepo } from '../../../apps/server/src/db/repo/index.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { apiFor } from '../../helpers/api.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let asked: string[]

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
  asked = []
})

afterEach(() => {
  opened.close()
})

/**
 * An API whose charger is connected and answers everything Accepted.
 *
 * The double has to call `onQueued`, as the real runner does before its first
 * await: the endpoint answers 202 with that row id, and a double that skips it
 * would make the route look broken when it is not.
 */
const connectedApi = async () =>
  await apiFor(opened, {
    commandRunnerFor: () => async (action, payload, options) => {
      asked.push(action)
      const commandId = commandRepo.openCommand(opened.db, {
        chargerId,
        action,
        requestPayload: payload,
      })
      options?.onQueued?.(commandId)
      return { status: 'Accepted', payload: { status: 'Accepted' }, commandId }
    },
  })

const post = async (action: string, payload: Record<string, unknown>) => {
  const app = await connectedApi()
  return await app.inject({
    method: 'POST',
    url: '/api/chargers/CS-1/commands',
    payload: { action, payload },
  })
}

/** Put a connector into the state a charger would have reported. */
const reportStatus = (connectorNumber: number, status: ConnectorStatus): void => {
  connectorRepo.recordConnectorStatus(opened.db, chargerId, connectorNumber, {
    status,
    errorCode: 'NoError',
    reportedAt: new Date('2026-12-24T08:00:00.000Z'),
    receivedAt: new Date('2026-12-24T08:00:00.000Z'),
  })
}

const liveTransaction = (): number =>
  transactionRepo.startTransaction(opened.db, {
    chargerId,
    connectorId: 1,
    idTag: 'TAG-A',
    meterStart: 1_000,
    startedAt: new Date('2026-12-24T08:00:00.000Z'),
    receivedAt: new Date('2026-12-24T08:00:00.000Z'),
  })

describe('asking a charger to start a charge', () => {
  it('is accepted by the command endpoint', async () => {
    const reply = await post('RemoteStartTransaction', { idTag: 'TAG-A', connectorId: 1 })
    expect(reply.statusCode).toBe(202)
  })

  it('goes straight to the charger, because starting interrupts nobody', async () => {
    await post('RemoteStartTransaction', { idTag: 'TAG-A', connectorId: 1 })
    expect(asked).toEqual(['RemoteStartTransaction'])
  })

  it('refuses a request with no idTag, which no charger could act on', async () => {
    const reply = await post('RemoteStartTransaction', { connectorId: 1 })
    expect(reply.statusCode).toBe(400)
  })
})

describe('asking a charger to stop a charge', () => {
  it('waits for a person rather than reaching the charger', async () => {
    const transactionId = liveTransaction()
    const reply = await post('RemoteStopTransaction', { transactionId })

    expect(reply.statusCode).toBe(202)
    expect(asked, 'a remote stop must not reach the charger unapproved').toEqual([])

    const commandId = reply.json().commandId as number
    expect(commandRepo.findCommand(opened.db, commandId)?.status).toBe('PendingApproval')
  })

  it('refuses a request naming no transaction', async () => {
    const reply = await post('RemoteStopTransaction', {})
    expect(reply.statusCode).toBe(400)
  })
})

/**
 * The connector's own report is the only evidence of physical reality we have,
 * and until now the start path ignored it.
 *
 * A charge point that is asked to start on a connector already charging accepts
 * the request, announces a StartTransaction, and then abandons it — and OCPP
 * 1.6 gives it no frame with which to say so. The session we wrote stays Active
 * for ever. Refusing here is what stops that record existing at all.
 */
describe('starting a charge on a connector that cannot begin one', () => {
  it('is refused when the connector is already charging', async () => {
    reportStatus(1, 'Charging')

    const reply = await post('RemoteStartTransaction', { idTag: 'TAG-A', connectorId: 1 })

    expect(reply.statusCode).toBe(409)
  })

  /**
   * §5.12 makes `connectorId` optional so the charge point may pick a free
   * socket, which is the honest default — it knows which are free and we do
   * not. But a charger with nothing free has no choice to make, and asking it
   * to find one produces the same abandoned StartTransaction as naming an
   * occupied connector does. Connector 0 is not a socket and is not counted.
   */
  it('is refused when no connector is free and the choice was left to the charger', async () => {
    reportStatus(1, 'Charging')
    reportStatus(2, 'Faulted')

    const reply = await post('RemoteStartTransaction', { idTag: 'TAG-A' })

    expect(reply.statusCode).toBe(409)
  })

  /**
   * The refusal is the whole point: a start that was refused and sent anyway
   * would leave exactly the abandoned row the gate exists to prevent, and no
   * command row should be opened for a call that never goes out either.
   */
  it('reaches neither the charger nor the command log', async () => {
    reportStatus(1, 'Charging')

    const reply = await post('RemoteStartTransaction', { idTag: 'TAG-A', connectorId: 1 })

    expect(asked).toEqual([])
    expect(reply.json()).toEqual({
      error: 'connector 1 is Charging, so no charge can start there',
    })
  })

  it('is allowed when the charger has a free socket to choose', async () => {
    reportStatus(1, 'Charging')
    reportStatus(2, 'Preparing')

    const reply = await post('RemoteStartTransaction', { idTag: 'TAG-A' })

    expect(reply.statusCode).toBe(202)
  })
})
