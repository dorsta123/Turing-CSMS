/**
 * The vocabularies Phase 1 stores and the UI will display.
 *
 * Each is declared once, `as const`, so the array is the single source of
 * truth: the union type is derived from it, the database CHECK constraints are
 * generated from it, and a Zod enum validates against it. Adding a value in
 * one place therefore cannot leave another place behind.
 */

/** What we answer a charger's BootNotification with (OCPP RegistrationStatus). */
export const REGISTRATION_STATUSES = ['Pending', 'Accepted', 'Rejected'] as const
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number]

/**
 * Our own view of whether a charger is reachable. Not an OCPP concept: OCPP
 * has no "offline" message, because a charger that has gone silent cannot tell
 * us so. This is inferred from the socket and the heartbeat watchdog.
 */
export const CONNECTION_STATUSES = ['NeverSeen', 'Online', 'Offline'] as const
export type ConnectionStatus = (typeof CONNECTION_STATUSES)[number]

/** The nine states a connector can report (§4.9, StatusNotification.req). */
export const CONNECTOR_STATUSES = [
  'Available',
  'Preparing',
  'Charging',
  'SuspendedEVSE',
  'SuspendedEV',
  'Finishing',
  'Reserved',
  'Unavailable',
  'Faulted',
] as const
export type ConnectorStatus = (typeof CONNECTOR_STATUSES)[number]

/**
 * The fate of a call we made to a charger.
 *
 * `Accepted` and `Rejected` mirror what the charger answered; the last three
 * are ours, for the cases where no useful answer came back at all.
 */
export const COMMAND_STATUSES = [
  'Pending',
  'Accepted',
  'Rejected',
  'TimedOut',
  'Error',
] as const
export type CommandStatus = (typeof COMMAND_STATUSES)[number]
