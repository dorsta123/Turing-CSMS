import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import {
  chargerRepo,
  commandRepo,
  configKeyRepo,
  connectorRepo,
  settingsRepo,
} from '../../../apps/server/src/db/repo/index.js'
import { freshDb, seedCharger } from '../../helpers/db.js'

let opened: OpenDatabase

beforeEach(() => {
  opened = freshDb()
})

afterEach(() => {
  opened.close()
})

const AT = new Date('2026-12-12T09:00:00.000Z')

describe('chargers', () => {
  it('round-trips what it was given', () => {
    const row = seedCharger(opened, {
      identity: 'CS-SIEMENS',
      vendor: 'SIEMENS',
      model: 'SIEMENSXX213',
      connectorCount: 2,
      heartbeatIntervalS: 60,
    })
    const found = chargerRepo.findChargerByIdentity(opened.db, 'CS-SIEMENS')
    expect(found).toMatchObject({
      id: row.id,
      identity: 'CS-SIEMENS',
      vendor: 'SIEMENS',
      connectorCount: 2,
      heartbeatIntervalS: 60,
    })
  })

  it('starts a charger Pending and never-seen', () => {
    const row = seedCharger(opened)
    expect(row.registrationStatus).toBe('Pending')
    expect(row.connectionStatus).toBe('NeverSeen')
    expect(row.lastSeenAt).toBeNull()
    expect(row.onboardedAt).toBeNull()
    expect(row.needsOnboarding).toBe(false)
  })

  it('keeps the credential hash out of the record the API returns', () => {
    const row = seedCharger(opened)
    const record = chargerRepo.toRecord(row)
    expect(JSON.stringify(record)).not.toContain('scrypt')
    expect(Object.keys(record)).not.toContain('authKeyHash')
  })

  it('finds nothing for an identity that does not exist', () => {
    expect(chargerRepo.findChargerByIdentity(opened.db, 'ghost')).toBeUndefined()
    expect(chargerRepo.findChargerById(opened.db, 404)).toBeUndefined()
  })

  it('lists in a stable order rather than insertion order', () => {
    seedCharger(opened, { identity: 'CS-Z' })
    seedCharger(opened, { identity: 'CS-A' })
    seedCharger(opened, { identity: 'CS-M' })
    expect(chargerRepo.listChargers(opened.db).map(c => c.identity)).toEqual([
      'CS-A',
      'CS-M',
      'CS-Z',
    ])
  })

  it('records the time the charger was last heard from', () => {
    const row = seedCharger(opened)
    chargerRepo.touchCharger(opened.db, row.id, AT)
    expect(chargerRepo.findChargerById(opened.db, row.id)?.lastSeenAt).toBe(
      '2026-12-12T09:00:00.000Z'
    )
  })

  it('writes timestamps in the same format as the column defaults', () => {
    const row = seedCharger(opened)
    chargerRepo.touchCharger(opened.db, row.id, AT)
    const fresh = chargerRepo.findChargerById(opened.db, row.id)
    const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
    expect(fresh?.createdAt).toMatch(iso)
    expect(fresh?.lastSeenAt).toMatch(iso)
  })

  it('patches only what it is given', () => {
    const row = seedCharger(opened, { vendor: 'before' })
    chargerRepo.updateCharger(opened.db, row.id, { registrationStatus: 'Accepted' })
    const fresh = chargerRepo.findChargerById(opened.db, row.id)
    expect(fresh?.registrationStatus).toBe('Accepted')
    expect(fresh?.vendor).toBe('before')
  })

  it('takes everything online offline, and leaves the rest alone', () => {
    const online = seedCharger(opened, { identity: 'CS-ON' })
    const never = seedCharger(opened, { identity: 'CS-NEW' })
    chargerRepo.updateCharger(opened.db, online.id, { connectionStatus: 'Online' })

    // No socket survives a restart, so nothing may still claim to be online.
    expect(chargerRepo.markAllOffline(opened.db)).toBe(1)
    expect(chargerRepo.findChargerById(opened.db, online.id)?.connectionStatus).toBe('Offline')
    expect(chargerRepo.findChargerById(opened.db, never.id)?.connectionStatus).toBe('NeverSeen')
  })

  it('counts and deletes', () => {
    const row = seedCharger(opened)
    expect(chargerRepo.countChargers(opened.db)).toBe(1)
    expect(chargerRepo.deleteCharger(opened.db, row.id)).toBe(true)
    expect(chargerRepo.deleteCharger(opened.db, row.id)).toBe(false)
    expect(chargerRepo.countChargers(opened.db)).toBe(0)
  })
})

describe('connectors', () => {
  it('creates one row per socket plus connector 0', () => {
    const row = seedCharger(opened, { connectorCount: 3 })
    const found = connectorRepo.listConnectors(opened.db, row.id)
    expect(found.map(c => c.connectorNumber)).toEqual([0, 1, 2, 3])
    // Nothing reported yet: the operator sees the shape, not invented data.
    expect(found.every(c => c.status === null)).toBe(true)
  })

  it('records a status report', () => {
    const row = seedCharger(opened)
    connectorRepo.recordConnectorStatus(opened.db, row.id, 1, {
      status: 'Charging',
      errorCode: 'NoError',
      info: 'session running',
      reportedAt: AT,
      receivedAt: AT,
    })
    expect(connectorRepo.findConnector(opened.db, row.id, 1)).toMatchObject({
      status: 'Charging',
      errorCode: 'NoError',
      info: 'session running',
    })
  })

  it('keeps the charger\'s event time apart from our receipt time', () => {
    // A charger buffers while offline and flushes with its original
    // timestamps. Using receipt time as event time would misdate the lot.
    const row = seedCharger(opened)
    const reported = new Date('2026-12-12T06:00:00.000Z')
    const received = new Date('2026-12-12T09:00:00.000Z')
    connectorRepo.recordConnectorStatus(opened.db, row.id, 1, {
      status: 'Faulted',
      errorCode: 'GroundFailure',
      reportedAt: reported,
      receivedAt: received,
    })
    const found = connectorRepo.findConnector(opened.db, row.id, 1)
    expect(found?.reportedAt).toBe('2026-12-12T06:00:00.000Z')
    expect(found?.receivedAt).toBe('2026-12-12T09:00:00.000Z')
  })

  it('overwrites a connector rather than growing a second row for it', () => {
    const row = seedCharger(opened)
    for (const status of ['Preparing', 'Charging', 'Finishing'] as const) {
      connectorRepo.recordConnectorStatus(opened.db, row.id, 1, {
        status,
        errorCode: 'NoError',
        reportedAt: AT,
        receivedAt: AT,
      })
    }
    expect(connectorRepo.listConnectors(opened.db, row.id)).toHaveLength(3)
    expect(connectorRepo.findConnector(opened.db, row.id, 1)?.status).toBe('Finishing')
  })

  it('accepts a connector the operator never entered', () => {
    // The charger knows how many sockets it has; the form was a guess.
    const row = seedCharger(opened, { connectorCount: 1 })
    connectorRepo.recordConnectorStatus(opened.db, row.id, 7, {
      status: 'Available',
      errorCode: 'NoError',
      reportedAt: AT,
      receivedAt: AT,
    })
    expect(connectorRepo.findConnector(opened.db, row.id, 7)?.status).toBe('Available')
  })

  it('lists by connector number even when reported out of order', () => {
    // The rows created up front happen to be inserted in order, so only a
    // charger reporting an unexpected connector can prove the ordering is real.
    const row = seedCharger(opened, { connectorCount: 1 })
    for (const connectorNumber of [9, 4, 7]) {
      connectorRepo.recordConnectorStatus(opened.db, row.id, connectorNumber, {
        status: 'Available',
        errorCode: 'NoError',
        reportedAt: AT,
        receivedAt: AT,
      })
    }
    expect(connectorRepo.listConnectors(opened.db, row.id).map(c => c.connectorNumber)).toEqual([
      0, 1, 4, 7, 9,
    ])
  })

  it('clears a field the charger stopped sending', () => {
    const row = seedCharger(opened)
    const base = { status: 'Available', errorCode: 'NoError', reportedAt: AT, receivedAt: AT } as const
    connectorRepo.recordConnectorStatus(opened.db, row.id, 1, { ...base, info: 'was here' })
    connectorRepo.recordConnectorStatus(opened.db, row.id, 1, base)
    expect(connectorRepo.findConnector(opened.db, row.id, 1)?.info).toBeNull()
  })
})

describe('configuration keys', () => {
  it('records what the charger reported', () => {
    const row = seedCharger(opened)
    configKeyRepo.recordConfigKeys(opened.db, row.id, [
      { key: 'HeartbeatInterval', value: '300', readonly: false },
      { key: 'SupportedFeatureProfiles', value: 'Core', readonly: true },
    ])
    const keys = configKeyRepo.listConfigKeys(opened.db, row.id)
    expect(keys.map(k => k.key)).toEqual(['HeartbeatInterval', 'SupportedFeatureProfiles'])
    expect(keys.find(k => k.key === 'SupportedFeatureProfiles')?.readonly).toBe(true)
  })

  it('keeps a key the charger reported with no value', () => {
    // Knowing the key exists is itself information.
    const row = seedCharger(opened)
    configKeyRepo.recordConfigKeys(opened.db, row.id, [{ key: 'MeterType', readonly: false }])
    expect(configKeyRepo.findConfigKey(opened.db, row.id, 'MeterType')).toMatchObject({
      key: 'MeterType',
      value: null,
    })
  })

  it('updates a key rather than duplicating it', () => {
    const row = seedCharger(opened)
    configKeyRepo.recordConfigKeys(opened.db, row.id, [
      { key: 'HeartbeatInterval', value: '30', readonly: false },
    ])
    configKeyRepo.recordConfigKeys(opened.db, row.id, [
      { key: 'HeartbeatInterval', value: '300', readonly: false },
    ])
    expect(configKeyRepo.listConfigKeys(opened.db, row.id)).toHaveLength(1)
    expect(configKeyRepo.findConfigKey(opened.db, row.id, 'HeartbeatInterval')?.value).toBe('300')
  })

  it('keeps keys a later read did not mention', () => {
    // A charger may answer with a subset. Deleting the rest would discard
    // facts we already have.
    const row = seedCharger(opened)
    configKeyRepo.recordConfigKeys(opened.db, row.id, [
      { key: 'A', value: '1', readonly: false },
      { key: 'B', value: '2', readonly: false },
    ])
    configKeyRepo.recordConfigKeys(opened.db, row.id, [{ key: 'A', value: '9', readonly: false }])
    expect(configKeyRepo.listConfigKeys(opened.db, row.id).map(k => k.key)).toEqual(['A', 'B'])
  })

  it('does nothing, and does not fail, when given no keys', () => {
    const row = seedCharger(opened)
    expect(() => configKeyRepo.recordConfigKeys(opened.db, row.id, [])).not.toThrow()
    expect(configKeyRepo.listConfigKeys(opened.db, row.id)).toHaveLength(0)
  })

  it('keeps one charger\'s keys out of another\'s', () => {
    const a = seedCharger(opened, { identity: 'CS-A' })
    const b = seedCharger(opened, { identity: 'CS-B' })
    configKeyRepo.recordConfigKeys(opened.db, a.id, [{ key: 'K', value: 'a', readonly: false }])
    configKeyRepo.recordConfigKeys(opened.db, b.id, [{ key: 'K', value: 'b', readonly: false }])
    expect(configKeyRepo.findConfigKey(opened.db, a.id, 'K')?.value).toBe('a')
    expect(configKeyRepo.findConfigKey(opened.db, b.id, 'K')?.value).toBe('b')
  })
})

describe('commands', () => {
  it('opens Pending before the call goes out', () => {
    // A charger that never answers must still leave evidence that we asked.
    const row = seedCharger(opened)
    const id = commandRepo.openCommand(opened.db, {
      chargerId: row.id,
      action: 'GetConfiguration',
      requestPayload: { key: ['HeartbeatInterval'] },
    })
    expect(commandRepo.findCommand(opened.db, id)).toMatchObject({
      action: 'GetConfiguration',
      status: 'Pending',
      requestPayload: '{"key":["HeartbeatInterval"]}',
      resolvedAt: null,
    })
  })

  it('resolves with what the charger answered', () => {
    const row = seedCharger(opened)
    const id = commandRepo.openCommand(opened.db, {
      chargerId: row.id,
      action: 'Reset',
      requestPayload: { type: 'Soft' },
    })
    commandRepo.resolveCommand(opened.db, id, {
      status: 'Accepted',
      responsePayload: { status: 'Accepted' },
      durationMs: 42,
      at: AT,
    })
    expect(commandRepo.findCommand(opened.db, id)).toMatchObject({
      status: 'Accepted',
      responsePayload: '{"status":"Accepted"}',
      durationMs: 42,
      resolvedAt: '2026-12-12T09:00:00.000Z',
    })
  })

  it('records a charger that refused at the RPC level', () => {
    const row = seedCharger(opened)
    const id = commandRepo.openCommand(opened.db, {
      chargerId: row.id,
      action: 'TriggerMessage',
      requestPayload: {},
    })
    commandRepo.resolveCommand(opened.db, id, {
      status: 'Error',
      errorCode: 'NotSupported',
      errorDescription: 'this charger cannot do that',
    })
    expect(commandRepo.findCommand(opened.db, id)).toMatchObject({
      status: 'Error',
      errorCode: 'NotSupported',
      responsePayload: null,
    })
  })

  it('records a call that was never answered', () => {
    const row = seedCharger(opened)
    const id = commandRepo.openCommand(opened.db, {
      chargerId: row.id,
      action: 'Reset',
      requestPayload: {},
    })
    commandRepo.resolveCommand(opened.db, id, { status: 'TimedOut' })
    expect(commandRepo.findCommand(opened.db, id)?.status).toBe('TimedOut')
  })

  it('lists one charger\'s history newest first', () => {
    const row = seedCharger(opened)
    for (const action of ['First', 'Second', 'Third']) {
      commandRepo.openCommand(opened.db, { chargerId: row.id, action, requestPayload: {} })
    }
    expect(commandRepo.listCommands(opened.db, row.id).map(c => c.action)).toEqual([
      'Third',
      'Second',
      'First',
    ])
  })

  it('groups the steps of one onboarding run, in order', () => {
    const row = seedCharger(opened)
    const runId = 'run-1'
    for (const action of ['GetConfiguration', 'ChangeConfiguration', 'TriggerMessage']) {
      commandRepo.openCommand(opened.db, {
        chargerId: row.id,
        action,
        requestPayload: {},
        onboardingRunId: runId,
      })
    }
    commandRepo.openCommand(opened.db, { chargerId: row.id, action: 'Unrelated', requestPayload: {} })

    expect(commandRepo.listOnboardingRun(opened.db, runId).map(c => c.action)).toEqual([
      'GetConfiguration',
      'ChangeConfiguration',
      'TriggerMessage',
    ])
  })
})

describe('settings', () => {
  it('defaults to refusing chargers we were never told about', () => {
    expect(settingsRepo.readSettings(opened.db)).toEqual({ allowUnknownChargers: false })
  })

  it('round-trips a change', () => {
    expect(settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })).toEqual({
      allowUnknownChargers: true,
    })
    expect(settingsRepo.readSettings(opened.db).allowUnknownChargers).toBe(true)
  })

  it('falls back to the default for a key nobody has set', () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    settingsRepo.clearSetting(opened.db, 'allowUnknownChargers')
    expect(settingsRepo.readSettings(opened.db).allowUnknownChargers).toBe(false)
  })

  it('survives a row holding something that is not JSON', () => {
    // A hand-edited database must not stop the server from booting.
    opened.sqlite
      .prepare('insert into settings (key, value) values (?, ?)')
      .run('allowUnknownChargers', 'not json at all')
    expect(() => settingsRepo.readSettings(opened.db)).not.toThrow()
    expect(settingsRepo.readSettings(opened.db).allowUnknownChargers).toBe(false)
  })

  it('survives a row holding JSON of the wrong type', () => {
    opened.sqlite
      .prepare('insert into settings (key, value) values (?, ?)')
      .run('allowUnknownChargers', '"yes please"')
    expect(settingsRepo.readSettings(opened.db).allowUnknownChargers).toBe(false)
  })

  it('skips a key given explicitly as undefined', () => {
    // Partial<Settings> allows an explicit undefined. Writing it would store
    // the string "undefined" or break the NOT NULL column.
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    expect(
      settingsRepo.writeSettings(opened.db, { allowUnknownChargers: undefined }).allowUnknownChargers
    ).toBe(true)
    const stored = opened.sqlite
      .prepare('select value from settings where key = ?')
      .get('allowUnknownChargers') as { value: string } | undefined
    expect(stored?.value).toBe('true')
  })

  it('ignores a key it does not know about', () => {
    opened.sqlite.prepare('insert into settings (key, value) values (?, ?)').run('fromFuture', '1')
    expect(settingsRepo.readSettings(opened.db)).toEqual({ allowUnknownChargers: false })
  })
})
