import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { OCPP_ERROR_CODES, OcppError } from '../../../apps/server/src/ocpp/errors.js'
import {
  hasSchema,
  knownActions,
  schemaCount,
} from '../../../apps/server/src/ocpp/schema-registry.js'
import { validate } from '../../../apps/server/src/ocpp/validate.js'

const SCHEMA_DIR = fileURLToPath(
  new URL('../../../apps/server/src/ocpp/json-schemas/1.6/', import.meta.url)
)

/** Run `validate` and hand back the OcppError it threw. Fails if it didn't throw. */
const expectRejected = (action: string, dir: 'req' | 'conf', payload: unknown): OcppError => {
  try {
    validate(action, dir, payload)
  } catch (error) {
    expect(error).toBeInstanceOf(OcppError)
    return error as OcppError
  }
  throw new Error(`expected ${action} (${dir}) to be rejected, but it passed`)
}

const VALID_BOOT = {
  chargePointVendor: 'Turing',
  chargePointModel: 'TC-1',
}

describe('schema set', () => {
  it('compiles every vendored schema', () => {
    const onDisk = readdirSync(SCHEMA_DIR).filter(f => f.endsWith('.json'))
    expect(onDisk).toHaveLength(78)
    expect(schemaCount).toBe(78)
  })

  it('covers 39 actions in both directions, with no key collisions', () => {
    const actions = knownActions()
    expect(actions).toHaveLength(39)
    for (const action of actions) {
      expect(hasSchema(action, 'req'), `${action} req`).toBe(true)
      expect(hasSchema(action, 'conf'), `${action} conf`).toBe(true)
    }
    expect(schemaCount).toBe(actions.length * 2)
  })

  it('finds the security actions, whose $ids follow a different convention', () => {
    // These eleven declare $id as "...<Action>.conf" while the file is named
    // "<Action>Response.json". Keying by $id would lose them.
    for (const action of [
      'CertificateSigned',
      'DeleteCertificate',
      'ExtendedTriggerMessage',
      'GetInstalledCertificateIds',
      'GetLog',
      'InstallCertificate',
      'LogStatusNotification',
      'SecurityEventNotification',
      'SignCertificate',
      'SignedFirmwareStatusNotification',
      'SignedUpdateFirmware',
    ]) {
      expect(hasSchema(action, 'conf'), `${action} conf`).toBe(true)
    }
  })

  it('leaves the vendored files untouched on disk', () => {
    // The loader rewrites $schema in memory. If it ever wrote back, the files
    // would stop being a verbatim CC BY-ND redistribution.
    const drafts = new Set(
      readdirSync(SCHEMA_DIR)
        .filter(f => f.endsWith('.json'))
        .map(f => JSON.parse(readFileSync(join(SCHEMA_DIR, f), 'utf8')).$schema as string)
    )
    expect([...drafts].sort()).toEqual([
      'http://json-schema.org/draft-04/schema#',
      'http://json-schema.org/draft-06/schema#',
    ])
  })
})

describe('accepting valid payloads', () => {
  it('accepts a minimal BootNotification', () => {
    expect(() => validate('BootNotification', 'req', VALID_BOOT)).not.toThrow()
  })

  it('accepts a fully populated BootNotification', () => {
    expect(() =>
      validate('BootNotification', 'req', {
        ...VALID_BOOT,
        chargePointSerialNumber: 'CP-0001',
        chargeBoxSerialNumber: 'CB-0001',
        firmwareVersion: '1.0.0',
        iccid: '',
        imsi: '',
        meterType: 'AC',
        meterSerialNumber: 'M-0001',
      })
    ).not.toThrow()
  })

  it('accepts an empty Heartbeat', () => {
    expect(() => validate('Heartbeat', 'req', {})).not.toThrow()
  })

  it('accepts a BootNotificationResponse', () => {
    // Guards the OCA quirk: this schema puts `additionalProperties: false` on
    // the `status` *string* subschema, where the keyword does nothing. If Ajv
    // ever started honouring it there, this would fail.
    expect(() =>
      validate('BootNotification', 'conf', {
        status: 'Accepted',
        currentTime: new Date().toISOString(),
        interval: 300,
      })
    ).not.toThrow()
  })

  it('accepts a StatusNotification for connector 0', () => {
    expect(() =>
      validate('StatusNotification', 'req', {
        connectorId: 0,
        errorCode: 'NoError',
        status: 'Available',
      })
    ).not.toThrow()
  })
})

describe('error codes', () => {
  it('reports NotImplemented for an action with no schema', () => {
    const error = expectRejected('TeleportVehicle', 'req', {})
    expect(error.code).toBe('NotImplemented')
    expect(error.message).toContain('TeleportVehicle')
  })

  it('reports NotImplemented per direction, not per action', () => {
    expect(() => validate('BootNotification', 'req', VALID_BOOT)).not.toThrow()
    const error = expectRejected('BootNotification', 'conf', VALID_BOOT)
    expect(error.code).not.toBe('NotImplemented')
  })

  it('reports FormationViolation when a required field is missing', () => {
    const error = expectRejected('BootNotification', 'req', {})
    expect(error.code).toBe('FormationViolation')
  })

  it('reports FormationViolation for an unexpected field', () => {
    const error = expectRejected('Heartbeat', 'req', { uptime: 42 })
    expect(error.code).toBe('FormationViolation')
  })

  it('reports TypeConstraintViolation for the wrong data type', () => {
    const error = expectRejected('StatusNotification', 'req', {
      connectorId: '1',
      errorCode: 'NoError',
      status: 'Available',
    })
    expect(error.code).toBe('TypeConstraintViolation')
  })

  it('reports TypeConstraintViolation when the payload is not an object', () => {
    expect(expectRejected('Heartbeat', 'req', 'not-an-object').code).toBe(
      'TypeConstraintViolation'
    )
    expect(expectRejected('Heartbeat', 'req', null).code).toBe('TypeConstraintViolation')
  })

  it('reports PropertyConstraintViolation for a value outside its constraint', () => {
    const error = expectRejected('BootNotification', 'req', {
      ...VALID_BOOT,
      chargePointVendor: 'x'.repeat(21),
    })
    expect(error.code).toBe('PropertyConstraintViolation')
  })

  it('reports PropertyConstraintViolation for a value outside an enum', () => {
    const error = expectRejected('StatusNotification', 'req', {
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Vibing',
    })
    expect(error.code).toBe('PropertyConstraintViolation')
  })

  it('reports OccurrenceConstraintViolation for a too-short array', () => {
    const error = expectRejected('GetInstalledCertificateIds', 'conf', {
      status: 'Accepted',
      certificateHashData: [],
    })
    expect(error.code).toBe('OccurrenceConstraintViolation')
  })

  it('only ever uses codes from the OCPP-J error set', () => {
    const codes = [
      expectRejected('TeleportVehicle', 'req', {}).code,
      expectRejected('BootNotification', 'req', {}).code,
      expectRejected('Heartbeat', 'req', { uptime: 1 }).code,
      expectRejected('Heartbeat', 'req', 7).code,
      expectRejected('StatusNotification', 'req', {
        connectorId: 1,
        errorCode: 'NoError',
        status: 'Vibing',
      }).code,
    ]
    for (const code of codes) {
      expect(OCPP_ERROR_CODES).toContain(code)
    }
  })
})

describe('the SAP simulator serial-number payload', () => {
  // The simulator generates a 9-char prefix plus 32 hex chars. The spec caps
  // chargeBoxSerialNumber at 25. This is the real payload five of its ten
  // stations send, and Turing-CSMS has to reject it for the right reason.
  const serial = `CS-KEBA-1${'a1b2c3d4'.repeat(4)}`

  it('is 41 characters, against a cap of 25', () => {
    expect(serial).toHaveLength(41)
  })

  it('is rejected as a property constraint, naming the field and the cap', () => {
    const error = expectRejected('BootNotification', 'req', {
      ...VALID_BOOT,
      chargeBoxSerialNumber: serial,
    })
    expect(error.code).toBe('PropertyConstraintViolation')
    expect(error.message).toContain('/chargeBoxSerialNumber')
    expect(error.details.errors).toMatchObject([
      { keyword: 'maxLength', instancePath: '/chargeBoxSerialNumber' },
    ])
  })

  it('accepts the same payload once the serial fits', () => {
    expect(() =>
      validate('BootNotification', 'req', {
        ...VALID_BOOT,
        chargeBoxSerialNumber: serial.slice(0, 25),
      })
    ).not.toThrow()
  })
})

describe('date-time format enforcement', () => {
  // ajv-formats is what makes `format` mean anything. Without it every one of
  // these passes silently, and nothing else in this file would notice.
  it('accepts a real ISO timestamp', () => {
    expect(() =>
      validate('StopTransaction', 'req', {
        transactionId: 1,
        meterStop: 1000,
        timestamp: '2026-12-09T10:30:00Z',
      })
    ).not.toThrow()
  })

  it('rejects a timestamp that is merely a string', () => {
    const error = expectRejected('StopTransaction', 'req', {
      transactionId: 1,
      meterStop: 1000,
      timestamp: 'yesterday afternoon',
    })
    expect(error.code).toBe('PropertyConstraintViolation')
    expect(error.details.errors).toMatchObject([
      { keyword: 'format', instancePath: '/timestamp' },
    ])
  })

  it('rejects an impossible date', () => {
    expectRejected('StopTransaction', 'req', {
      transactionId: 1,
      meterStop: 1000,
      timestamp: '2026-02-30T10:30:00Z',
    })
  })
})

describe('the loader rewrites only what it should', () => {
  it('keeps a property named "id" as a property', () => {
    // ClearChargingProfile.json carries both the draft-04 `id` keyword and a
    // property called `id`. A recursive rename would swap them.
    expect(() => validate('ClearChargingProfile', 'req', { id: 1 })).not.toThrow()
    expect(() =>
      validate('ClearChargingProfile', 'req', {
        id: 1,
        connectorId: 2,
        chargingProfilePurpose: 'TxProfile',
        stackLevel: 0,
      })
    ).not.toThrow()
  })

  it('rejects $id as an unexpected field', () => {
    expect(expectRejected('ClearChargingProfile', 'req', { $id: 1 }).code).toBe(
      'FormationViolation'
    )
  })
})

describe('validation is a gate, not a mapper', () => {
  it('does not mutate the payload it accepts', () => {
    const payload = { ...VALID_BOOT }
    const before = JSON.stringify(payload)
    validate('BootNotification', 'req', payload)
    expect(JSON.stringify(payload)).toBe(before)
    expect(Object.keys(payload)).toEqual(['chargePointVendor', 'chargePointModel'])
  })

  it('accepts a frozen payload', () => {
    // Anything that wrote defaults or coerced a type would throw here.
    const payload = Object.freeze({
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Charging',
      timestamp: '2026-12-09T10:30:00Z',
    })
    expect(() => validate('StatusNotification', 'req', payload)).not.toThrow()
  })

  it('does not strip unknown fields to make a payload pass', () => {
    const payload = { ...VALID_BOOT, nonsense: true }
    expectRejected('BootNotification', 'req', payload)
    expect(payload).toHaveProperty('nonsense', true)
  })

  it('does not coerce a numeric string into an integer', () => {
    const payload = { connectorId: '1', errorCode: 'NoError', status: 'Available' }
    expectRejected('StatusNotification', 'req', payload)
    expect(payload.connectorId).toBe('1')
  })
})

describe('error payload', () => {
  it('carries the action, the direction and every Ajv error', () => {
    const error = expectRejected('BootNotification', 'req', {
      chargePointVendor: 'x'.repeat(21),
      chargePointModel: 'y'.repeat(21),
    })
    expect(error.details).toMatchObject({ action: 'BootNotification', dir: 'req' })
    expect(error.details.errors).toHaveLength(2)
    expect(error.message).toContain('and 1 more')
  })

  it('is an Error, so it survives being thrown through async code', async () => {
    const error = expectRejected('Heartbeat', 'req', { x: 1 })
    expect(error).toBeInstanceOf(Error)
    expect(error.name).toBe('OcppError')
    await expect(Promise.reject(error)).rejects.toBeInstanceOf(OcppError)
  })
})
