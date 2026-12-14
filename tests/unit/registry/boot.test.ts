import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo } from '../../../apps/server/src/db/repo/index.js'
import { dispatchFrame } from '../../../apps/server/src/ocpp/dispatch.js'
import { MessageType } from '../../../apps/server/src/ocpp/frames.js'
import type { HandlerTable } from '../../../apps/server/src/ocpp/handlers.js'
import {
  type BootEvent,
  PENDING_RETRY_S,
  REJECTED_RETRY_S,
} from '../../../apps/server/src/registry/boot.js'
import { registryHandlers } from '../../../apps/server/src/registry/handlers.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let chargerId: number
let booted: BootEvent[]

const NOW = new Date('2026-12-12T10:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1', heartbeatIntervalS: 120 }).id
  booted = []
})

afterEach(() => {
  opened.close()
})

const handlers = (): HandlerTable =>
  registryHandlers({
    db: opened.db,
    now: () => NOW,
    onBoot: event => booted.push(event),
  })

const BOOT = {
  chargePointVendor: 'SIEMENS',
  chargePointModel: 'SIEMENSXX213',
}

/** Send a frame the way the session would, so dispatch validates both ways. */
const send = async (
  action: string,
  payload: Record<string, unknown>,
  table: HandlerTable = handlers(),
  id = chargerId
) => {
  const reply = await dispatchFrame(
    { type: MessageType.Call, id: 'm1', action, payload },
    table,
    {
      identity: 'CS-1',
      connection: { chargerId: id } as never,
      receivedAt: NOW,
    }
  )
  return reply
}

const answer = async (
  action: string,
  payload: Record<string, unknown>,
  table?: HandlerTable,
  id?: number
): Promise<Record<string, unknown>> => {
  const reply = await send(action, payload, table, id)
  if (reply == null || reply.type !== MessageType.CallResult) {
    throw new Error(`expected a result, got ${JSON.stringify(reply)}`)
  }
  return reply.payload
}

describe('what the charger told us', () => {
  it('is written down', async () => {
    await answer('BootNotification', {
      ...BOOT,
      chargePointSerialNumber: 'SN-123',
      firmwareVersion: '3.4.5',
    })
    expect(chargerRepo.findChargerById(opened.db, chargerId)).toMatchObject({
      vendor: 'SIEMENS',
      model: 'SIEMENSXX213',
      serialNumber: 'SN-123',
      firmwareVersion: '3.4.5',
    })
  })

  it('falls back to the charge box serial when the charge point has none', async () => {
    // The spec carries both. The charge point's identifies the unit; the
    // charge box's identifies the enclosure and is the older of the two.
    await answer('BootNotification', { ...BOOT, chargeBoxSerialNumber: 'BOX-9' })
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.serialNumber).toBe('BOX-9')
  })

  it('prefers the charge point serial when both are sent', async () => {
    await answer('BootNotification', {
      ...BOOT,
      chargePointSerialNumber: 'POINT-1',
      chargeBoxSerialNumber: 'BOX-9',
    })
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.serialNumber).toBe('POINT-1')
  })

  it('overwrites what the operator expected', async () => {
    // A re-flashed charger, or a different unit under the same identity, is
    // reporting the truth. The typed-in values were a guess.
    chargerRepo.updateCharger(opened.db, chargerId, { vendor: 'GUESSED', model: 'GUESSED' })
    await answer('BootNotification', BOOT)
    expect(chargerRepo.findChargerById(opened.db, chargerId)).toMatchObject({
      vendor: 'SIEMENS',
      model: 'SIEMENSXX213',
    })
  })

  it('clears a field the charger stopped reporting', async () => {
    await answer('BootNotification', { ...BOOT, firmwareVersion: '1.0' })
    await answer('BootNotification', BOOT)
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.firmwareVersion).toBeNull()
  })

  it('is written down even when we are about to refuse it', async () => {
    // Refusing a charger and then not knowing what it was would leave the
    // operator nothing to decide with.
    chargerRepo.updateCharger(opened.db, chargerId, { registrationStatus: 'Rejected' })
    const reply = await answer('BootNotification', BOOT)
    expect(reply.status).toBe('Rejected')
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.vendor).toBe('SIEMENS')
  })

  it('ignores an empty string, which is not a value', async () => {
    await answer('BootNotification', { ...BOOT, firmwareVersion: '' })
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.firmwareVersion).toBeNull()
  })
})

describe('what we answer', () => {
  it('tells a Pending charger it is Pending', async () => {
    expect(await answer('BootNotification', BOOT)).toMatchObject({ status: 'Pending' })
  })

  it('asks a Pending charger back soon, because approval needs a reboot', async () => {
    // §4.2.1: when the status is not Accepted, interval is the minimum wait
    // before the next BootNotification, not a heartbeat period. Approval only
    // takes effect on the next boot, so waiting five minutes to see it would
    // make the flow look broken.
    expect(await answer('BootNotification', BOOT)).toMatchObject({ interval: PENDING_RETRY_S })
    expect(PENDING_RETRY_S).toBeLessThan(60)
  })

  it('gives an Accepted charger its configured heartbeat interval', async () => {
    chargerRepo.updateCharger(opened.db, chargerId, { registrationStatus: 'Accepted' })
    expect(await answer('BootNotification', BOOT)).toMatchObject({
      status: 'Accepted',
      interval: 120,
    })
  })

  it('tells a Rejected charger to stop asking so often', async () => {
    chargerRepo.updateCharger(opened.db, chargerId, { registrationStatus: 'Rejected' })
    expect(await answer('BootNotification', BOOT)).toMatchObject({
      status: 'Rejected',
      interval: REJECTED_RETRY_S,
    })
    expect(REJECTED_RETRY_S).toBeGreaterThan(PENDING_RETRY_S)
  })

  it('carries the real current time, which is how a charger sets its clock', async () => {
    expect(await answer('BootNotification', BOOT)).toMatchObject({
      currentTime: '2026-12-12T10:00:00.000Z',
    })
  })

  it('passes its own reply through the response schema', async () => {
    // dispatch validates both directions, so a malformed answer here would
    // have become a CALLERROR rather than a result.
    const reply = await send('BootNotification', BOOT)
    expect(reply?.type).toBe(MessageType.CallResult)
  })
})

describe('the session becoming visible', () => {
  it('marks the charger online', async () => {
    await answer('BootNotification', BOOT)
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.connectionStatus).toBe('Online')
  })

  it('records when we last heard from it', async () => {
    await answer('BootNotification', BOOT)
    expect(chargerRepo.findChargerById(opened.db, chargerId)?.lastSeenAt).toBe(
      '2026-12-12T10:00:00.000Z'
    )
  })
})

describe('telling the rest of the system', () => {
  it('reports the decision it made', async () => {
    await answer('BootNotification', BOOT)
    expect(booted).toEqual([
      { chargerId, identity: 'CS-1', status: 'Pending', needsOnboarding: false },
    ])
  })

  it('reports that a charger is waiting to be onboarded again', async () => {
    chargerRepo.updateCharger(opened.db, chargerId, {
      registrationStatus: 'Accepted',
      needsOnboarding: true,
    })
    await answer('BootNotification', BOOT)
    expect(booted[0]).toMatchObject({ status: 'Accepted', needsOnboarding: true })
  })

  it('reports after the row is updated, not before', async () => {
    const seen: (string | null)[] = []
    const table = registryHandlers({
      db: opened.db,
      now: () => NOW,
      onBoot: () => seen.push(chargerRepo.findChargerById(opened.db, chargerId)?.vendor ?? null),
    })
    await answer('BootNotification', BOOT, table)
    expect(seen).toEqual(['SIEMENS'])
  })
})

describe('a session with no charger behind it', () => {
  it('is an internal error, not a refusal', async () => {
    // The upgrade authorized against a row that has since gone. That is our
    // problem and must not look to the charger like a rejected registration.
    const reply = await send('BootNotification', BOOT, handlers(), 999)
    expect(reply).toMatchObject({ type: MessageType.CallError, code: 'InternalError' })
    // The description matters: dispatch turns any unexpected throw into an
    // InternalError too, so the code alone cannot tell a deliberate refusal
    // from a TypeError on a row that was not there.
    expect(reply).toMatchObject({ description: expect.stringContaining('no charger record') })
  })

  it('does not create a charger out of thin air', async () => {
    await send('BootNotification', BOOT, handlers(), 999)
    expect(chargerRepo.countChargers(opened.db)).toBe(1)
  })
})
