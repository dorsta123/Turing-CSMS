import type { ChargerListResponse, ChargerRecord, ConnectorRecord } from '@turing/shared'

/** A charger as the API returns one, with anything a test cares about named. */
export const aCharger = (overrides: Partial<ChargerRecord> = {}): ChargerRecord => ({
  id: 1,
  identity: 'CS-1',
  registrationStatus: 'Accepted',
  connectionStatus: 'Online',
  vendor: 'Keba AG',
  model: 'KC-P30',
  serialNumber: null,
  firmwareVersion: '1.10.1',
  connectorCount: 1,
  heartbeatIntervalS: 300,
  onboardedAt: '2026-12-15T00:00:00.000Z',
  needsOnboarding: false,
  lastSeenAt: '2026-12-15T00:00:00.000Z',
  createdAt: '2026-12-14T00:00:00.000Z',
  ...overrides,
})

export const aConnector = (overrides: Partial<ConnectorRecord> = {}): ConnectorRecord => ({
  chargerId: 1,
  connectorNumber: 1,
  status: 'Available',
  errorCode: 'NoError',
  info: null,
  reportedAt: '2026-12-15T00:00:00.000Z',
  receivedAt: '2026-12-15T00:00:00.000Z',
  ...overrides,
})

/** The fleet response, which carries every charger's connectors alongside. */
export const aFleet = (
  chargers: readonly ChargerRecord[],
  connectors: readonly ConnectorRecord[] = []
): ChargerListResponse => ({ chargers, connectors })
