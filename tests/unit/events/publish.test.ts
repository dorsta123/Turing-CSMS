import type { ChargerUpdatedEvent, CsmsEvent } from '@turing/shared'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo } from '../../../apps/server/src/db/repo/index.js'
import { createEventBus } from '../../../apps/server/src/events/bus.js'
import { type Publisher, createPublisher } from '../../../apps/server/src/events/publish.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase
let published: CsmsEvent[]
let publisher: Publisher
let chargerId: number

const NOW = new Date('2026-12-15T00:00:00.000Z')

beforeEach(() => {
  opened = freshDb()
  published = []
  const bus = createEventBus()
  bus.subscribe(event => published.push(event))
  publisher = createPublisher({ bus, db: opened.db, now: () => NOW })
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
})

afterEach(() => {
  opened.close()
})

const updates = () =>
  published.filter((e): e is ChargerUpdatedEvent => e.type === 'charger.updated')

describe('announcing a charger change', () => {
  it('publishes the charger as it now stands', () => {
    chargerRepo.updateCharger(opened.db, chargerId, { registrationStatus: 'Accepted' })
    publisher.chargerUpdated(chargerId)
    expect(updates()[0]?.charger).toMatchObject({
      identity: 'CS-1',
      registrationStatus: 'Accepted',
    })
  })

  it('carries the whole record, not a patch', () => {
    // A merge needs every absent field to mean "unchanged", which a field that
    // was cleared cannot say.
    publisher.chargerUpdated(chargerId)
    expect(Object.keys(updates()[0]?.charger ?? {}).sort()).toEqual([
      'connectionStatus', 'connectorCount', 'createdAt', 'firmwareVersion', 'heartbeatIntervalS',
      'id', 'identity', 'lastSeenAt', 'model', 'needsOnboarding', 'onboardedAt',
      'registrationStatus', 'serialNumber', 'vendor',
    ])
  })

  it('never carries the credential hash', () => {
    publisher.chargerUpdated(chargerId)
    expect(JSON.stringify(published)).not.toContain('scrypt$')
    expect(updates()[0]?.charger).not.toHaveProperty('authKeyHash')
  })

  it('stamps the time', () => {
    publisher.chargerUpdated(chargerId)
    expect(updates()[0]?.at).toBe('2026-12-15T00:00:00.000Z')
  })

  it('says nothing about a charger that has no row', () => {
    // A charger deleted a moment after it changed is a real sequence, and
    // throwing here would take down a boot handler or the watchdog.
    expect(() => { publisher.chargerUpdated(999) }).not.toThrow()
    expect(published).toEqual([])
  })

  it('publishes a record it was handed without re-reading', () => {
    const record = chargerRepo.toRecord(chargerRepo.findChargerById(opened.db, chargerId)!)
    chargerRepo.deleteCharger(opened.db, chargerId)
    publisher.chargerUpdatedFrom(record)
    expect(updates()[0]?.charger.identity).toBe('CS-1')
  })
})

describe('announcing a connection', () => {
  it('publishes the connection and the new state together', () => {
    // The first is what a log line reports; the second is what a table row
    // renders from.
    publisher.chargerConnected(chargerId, 'CS-1')
    expect(published.map(e => e.type)).toEqual(['charger.connected', 'charger.updated'])
  })

  it('names the charger', () => {
    publisher.chargerConnected(chargerId, 'CS-1')
    expect(published[0]).toEqual({
      type: 'charger.connected',
      at: NOW.toISOString(),
      chargerId,
      identity: 'CS-1',
    })
  })

  it('still announces a connection for a charger with no row', () => {
    publisher.chargerConnected(999, 'CS-ghost')
    expect(published.map(e => e.type)).toEqual(['charger.connected'])
  })
})

describe('announcing a disconnection', () => {
  it('says the socket closed', () => {
    publisher.chargerDisconnected(chargerId, 'CS-1', 'socket')
    expect(published[0]).toMatchObject({ type: 'charger.disconnected', because: 'socket' })
  })

  it('says when it was the watchdog instead', () => {
    // The two look the same in a table and mean different things: one hung up,
    // the other stopped answering.
    publisher.chargerDisconnected(chargerId, 'CS-1', 'silence')
    expect(published[0]).toMatchObject({ because: 'silence' })
  })

  it('publishes the new state too', () => {
    publisher.chargerDisconnected(chargerId, 'CS-1', 'socket')
    expect(published.map(e => e.type)).toEqual(['charger.disconnected', 'charger.updated'])
  })
})

describe('announcing a connector', () => {
  it('publishes what the charger reported', () => {
    publisher.connectorStatusChanged({
      chargerId,
      identity: 'CS-1',
      connectorNumber: 2,
      status: 'Charging',
      errorCode: 'NoError',
    })
    expect(published[0]).toEqual({
      type: 'connector.status_changed',
      at: NOW.toISOString(),
      chargerId,
      identity: 'CS-1',
      connectorNumber: 2,
      status: 'Charging',
      errorCode: 'NoError',
    })
  })

  it('does not re-read the charger for it', () => {
    // A connector's status is not a charger's row, and a fleet table showing
    // connector chips reads them from this event.
    publisher.connectorStatusChanged({
      chargerId,
      identity: 'CS-1',
      connectorNumber: 1,
      status: 'Available',
      errorCode: 'NoError',
    })
    expect(published.map(e => e.type)).toEqual(['connector.status_changed'])
  })
})

describe('announcing a finished command', () => {
  it('publishes what it was and how it ended', () => {
    publisher.commandResolved({
      commandId: 7,
      chargerId,
      action: 'ChangeConfiguration',
      status: 'Accepted',
      durationMs: 120,
    })
    expect(published[0]).toEqual({
      type: 'command.resolved',
      at: NOW.toISOString(),
      commandId: 7,
      chargerId,
      action: 'ChangeConfiguration',
      status: 'Accepted',
      durationMs: 120,
    })
  })

  it('publishes a failure the same way', () => {
    publisher.commandResolved({
      commandId: 8,
      chargerId,
      action: 'Reset',
      status: 'TimedOut',
      durationMs: 30_000,
    })
    expect(published[0]).toMatchObject({ status: 'TimedOut' })
  })
})
