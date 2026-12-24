import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { commandRepo } from '../../../apps/server/src/db/repo/index.js'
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

/** A remote stop that a human approved and the charger answered Accepted. */
const acceptedRemoteStop = (ocppTransactionId: number): number => {
  const id = commandRepo.proposeCommand(opened.db, {
    chargerId,
    action: 'RemoteStopTransaction',
    requestPayload: { transactionId: ocppTransactionId },
    ocppTransactionId,
  })
  commandRepo.approveCommand(opened.db, id, {})
  commandRepo.resolveCommand(opened.db, id, { status: 'Accepted', responsePayload: {} })
  return id
}

describe('crediting a remote stop once the charge really ended', () => {
  it('moves it from Accepted to Fulfilled', () => {
    const id = acceptedRemoteStop(412)
    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Accepted')

    commandRepo.markRemoteStopFulfilled(opened.db, 412)

    const row = commandRepo.findCommand(opened.db, id)
    expect(row?.status).toBe('Fulfilled')
    expect(row?.fulfilledAt).not.toBeNull()
  })

  it('leaves a command for a different transaction alone', () => {
    const other = acceptedRemoteStop(999)
    commandRepo.markRemoteStopFulfilled(opened.db, 412)
    expect(commandRepo.findCommand(opened.db, other)?.status).toBe('Accepted')
  })

  it('does not credit a command still waiting for a person', () => {
    // Approval is what sends it. An unapproved command cannot have caused a
    // stop, so a charge ending while one waits is a coincidence, not a result.
    const id = commandRepo.proposeCommand(opened.db, {
      chargerId,
      action: 'RemoteStopTransaction',
      requestPayload: { transactionId: 412 },
      ocppTransactionId: 412,
    })

    commandRepo.markRemoteStopFulfilled(opened.db, 412)

    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('PendingApproval')
  })

  it('is harmless when no command asked for this stop at all', () => {
    expect(() => commandRepo.markRemoteStopFulfilled(opened.db, 412)).not.toThrow()
  })
})

describe('crediting a remote start once a charge really began', () => {
  const NOW = new Date('2026-12-24T12:00:00.000Z')

  const acceptedRemoteStart = (connectorId: number | undefined, resolvedAt: Date): number => {
    const id = commandRepo.openCommand(opened.db, {
      chargerId,
      action: 'RemoteStartTransaction',
      requestPayload: connectorId == null ? { idTag: 'TAG-A' } : { idTag: 'TAG-A', connectorId },
    })
    commandRepo.resolveCommand(opened.db, id, {
      status: 'Accepted',
      responsePayload: { status: 'Accepted' },
      at: resolvedAt,
    })
    return id
  }

  it('credits one accepted moments ago for that connector', () => {
    const id = acceptedRemoteStart(1, new Date(NOW.getTime() - 5_000))

    commandRepo.markRemoteStartFulfilled(opened.db, chargerId, 1, { at: NOW })

    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Fulfilled')
  })

  it('credits one that named no connector, since the charger chose', () => {
    const id = acceptedRemoteStart(undefined, new Date(NOW.getTime() - 5_000))

    commandRepo.markRemoteStartFulfilled(opened.db, chargerId, 2, { at: NOW })

    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Fulfilled')
  })

  it('ignores one that named a different connector', () => {
    const id = acceptedRemoteStart(2, new Date(NOW.getTime() - 5_000))

    commandRepo.markRemoteStartFulfilled(opened.db, chargerId, 1, { at: NOW })

    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Accepted')
  })

  it('ignores one older than the window, which this charge cannot be from', () => {
    // Somebody plugging a car in an hour after a remote start was accepted is
    // starting their own charge, not completing ours.
    const id = acceptedRemoteStart(1, new Date(NOW.getTime() - 3_600_000))

    commandRepo.markRemoteStartFulfilled(opened.db, chargerId, 1, { at: NOW })

    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('Accepted')
  })
})

describe('a remote stop of a session the CSMS had orphaned', () => {
  it('is credited when the charger reports the stop, through the real stop port', async () => {
    const transactionRepo = await import('../../../apps/server/src/db/repo/transactions.js')
    const { stopPort } = transactionRepo

    const ocppTransactionId = transactionRepo.startTransaction(opened.db, {
      chargerId,
      connectorId: 1,
      idTag: 'TAG-A',
      meterStart: 1_000,
      startedAt: new Date('2026-12-24T08:00:00.000Z'),
      receivedAt: new Date('2026-12-24T08:00:00.000Z'),
    })
    // A later start on the same connector displaced it, as D11 requires.
    transactionRepo.confirmTransaction(opened.db, ocppTransactionId)
    transactionRepo.closeSuperseded(opened.db, ocppTransactionId)

    const commandId = acceptedRemoteStop(ocppTransactionId)

    const outcome = stopPort(opened.db).recordOrphanedStop({
      identity: 'CS-1',
      ocppTransactionId,
      meterStop: 4_196,
      stoppedAt: new Date('2026-12-24T09:45:00.000Z'),
      receivedAt: new Date('2026-12-24T09:45:00.000Z'),
      stopReason: 'Remote',
      idTag: 'TAG-A',
    })
    expect(outcome).toBe('StopAbsorbed')

    stopPort(opened.db).markRemoteStopFulfilled?.(ocppTransactionId)

    expect(commandRepo.findCommand(opened.db, commandId)?.status).toBe('Fulfilled')
  })
})
