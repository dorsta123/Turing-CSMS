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
  /** Set when a person agreed to a command that needed agreeing to. */
  readonly approvedAt: string | null
  readonly approvedBy: string | null
  /**
   * When the physical consequence was seen, which is not the same as the
   * charger having accepted the call. Accepted-but-never-fulfilled is a real
   * and meaningful state: the charger agreed, and then nothing happened.
   */
  readonly fulfilledAt: string | null
  readonly ocppTransactionId: number | null
}

/**
 * One moment of a charging session, as the meter saw it.
 *
 * Drawn from the `meter_readings` view rather than the tall `meter_values`
 * table: storage keeps every measurand OCPP might send, and this is the pivot
 * of the two that anything actually charts. A measurand the charger never sent
 * is null, which is not the same as zero — one is a reading we do not have,
 * the other is a reading of nothing.
 */
export interface MeterReadingRecord {
  /** The charger's own clock, which is when the meter was read. */
  readonly sampledAt: string
  readonly energyWh: number | null
  readonly powerW: number | null
}
