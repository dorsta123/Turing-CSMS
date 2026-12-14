import type {
  CommandStatus,
  ConnectionStatus,
  ConnectorStatus,
  RegistrationStatus,
} from './statuses.js'

/**
 * A charge point as the operator sees it.
 *
 * `authKey` is absent here on purpose: it is returned exactly once, by the
 * endpoint that creates the charger, and only its hash is ever stored. A
 * charger that loses its key gets a new one rather than a reminder.
 */
export interface ChargerRecord {
  readonly id: number
  readonly identity: string
  readonly registrationStatus: RegistrationStatus
  readonly connectionStatus: ConnectionStatus
  /** What the charger actually reported at its last BootNotification. */
  readonly vendor: string | null
  readonly model: string | null
  readonly serialNumber: string | null
  readonly firmwareVersion: string | null
  /** Expected at creation, reconciled against what the charger reports. */
  readonly connectorCount: number
  readonly heartbeatIntervalS: number
  /** True once the onboarding sequence has run to completion. */
  readonly onboardedAt: string | null
  /** Set when a configuration change needs a reboot to take effect. */
  readonly needsOnboarding: boolean
  readonly lastSeenAt: string | null
  readonly createdAt: string
}

export interface ConnectorRecord {
  readonly chargerId: number
  /** 0 is the charge point itself rather than a socket. */
  readonly connectorNumber: number
  readonly status: ConnectorStatus | null
  readonly errorCode: string | null
  readonly info: string | null
  /** The charger's own timestamp for the change. */
  readonly reportedAt: string | null
  /** When the report reached us. Differs from reportedAt after an outage. */
  readonly receivedAt: string | null
}

export interface ConfigKeyRecord {
  readonly chargerId: number
  readonly key: string
  readonly value: string | null
  readonly readonly: boolean
  readonly readAt: string
}

export interface CommandRecord {
  readonly id: number
  readonly chargerId: number
  readonly action: string
  readonly requestPayload: string
  readonly status: CommandStatus
  readonly responsePayload: string | null
  readonly errorCode: string | null
  readonly errorDescription: string | null
  readonly createdAt: string
  readonly resolvedAt: string | null
  readonly durationMs: number | null
}
