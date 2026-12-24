import { CONNECTOR_STATUSES, type ConnectorRecord, type ConnectorStatus } from '@turing/shared'
import { describe, expect, it } from 'vitest'

import {
  refusalToStart,
  refusalToStartAnywhere,
} from '../../../apps/server/src/commands/start-gate.js'

const connector = (connectorNumber: number, status: ConnectorStatus | null): ConnectorRecord => ({
  chargerId: 1,
  connectorNumber,
  status,
  errorCode: status == null ? null : 'NoError',
  info: null,
  reportedAt: status == null ? null : '2026-12-24T08:00:00.000Z',
  receivedAt: status == null ? null : '2026-12-24T08:00:00.000Z',
})

/**
 * Listed here rather than imported from the gate, so this disagrees with the
 * implementation when the rule changes instead of agreeing with it by
 * construction.
 */
const REFUSED = [
  'Charging',
  'SuspendedEV',
  'SuspendedEVSE',
  'Finishing',
  'Faulted',
  'Unavailable',
  'Reserved',
]
const ALLOWED = ['Available', 'Preparing']

describe('whether a named connector can begin a charge', () => {
  it.each(REFUSED)('refuses a start on a connector reporting %s', status => {
    expect(refusalToStart([connector(1, status as ConnectorStatus)], 1)).toContain(status)
  })

  it.each(ALLOWED)('allows a start on a connector reporting %s', status => {
    expect(refusalToStart([connector(1, status as ConnectorStatus)], 1)).toBeNull()
  })

  it('accounts for every status OCPP defines, so a new one cannot be overlooked', () => {
    expect([...REFUSED, ...ALLOWED].sort()).toEqual([...CONNECTOR_STATUSES].sort())
  })

  it('allows a start on a connector that has never reported', () => {
    expect(refusalToStart([connector(1, null)], 1)).toBeNull()
  })

  /**
   * A charger may report connectors the operator never entered, so a socket we
   * hold no row for is one we know nothing about rather than one we know to be
   * busy. The charge point refuses an id it does not have, which is a better
   * answer than a guess of ours.
   */
  it('allows a start on a connector we hold no row for', () => {
    expect(refusalToStart([connector(1, 'Charging')], 2)).toBeNull()
  })

  it('names the connector and its state, so the reason is actionable', () => {
    expect(refusalToStart([connector(2, 'Finishing')], 2)).toBe(
      'connector 2 is Finishing, so no charge can start there'
    )
  })
})

describe('whether any connector can begin a charge', () => {
  it('refuses when every socket is occupied or out of service', () => {
    expect(
      refusalToStartAnywhere([
        connector(0, 'Available'),
        connector(1, 'Charging'),
        connector(2, 'Faulted'),
      ])
    ).toBe('no connector on this charger is free to begin a charge')
  })

  it('leaves the choice to the charger when one socket is free', () => {
    expect(refusalToStartAnywhere([connector(1, 'Charging'), connector(2, 'Available')])).toBeNull()
  })

  /**
   * Connector 0 is the charge point itself, not a socket. An `Available` 0 above
   * nothing but busy sockets must not read as somewhere to start.
   */
  it('does not count connector 0 as a socket', () => {
    expect(refusalToStartAnywhere([connector(0, 'Available'), connector(1, 'Charging')])).toBe(
      'no connector on this charger is free to begin a charge'
    )
  })

  it('allows a charger whose shape we have never been told', () => {
    expect(refusalToStartAnywhere([])).toBeNull()
  })
})
