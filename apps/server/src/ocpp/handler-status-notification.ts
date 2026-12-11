import type { Handler, HandlerContext } from './handlers.js'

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

export interface StatusReport {
  readonly identity: string
  readonly connectorId: number
  readonly status: ConnectorStatus
  readonly errorCode: string
  readonly at: Date
}

export interface StatusOptions {
  /** Called for each report. Phase 1 persists these; Phase 0 only observes. */
  readonly onStatus?: (report: StatusReport) => void
}

/**
 * Acknowledge a connector status change.
 *
 * The reply is `{}` — StatusNotificationResponse declares no properties at all
 * and forbids extras, so anything we added would be refused by our own gate.
 *
 * `connectorId` 0 means the charge point itself rather than a socket, which is
 * why this does not treat the id as an index into a list of connectors.
 *
 * The payload has already been validated by the time a handler sees it, so the
 * status is known to be one of the nine and the errorCode one of its sixteen.
 * The cast reflects that, rather than re-checking what the gate just checked.
 */
export const statusNotificationHandler = (options: StatusOptions = {}): Handler => {
  const { onStatus } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    onStatus?.({
      identity: context.identity,
      connectorId: payload.connectorId as number,
      status: payload.status as ConnectorStatus,
      errorCode: payload.errorCode as string,
      at: context.receivedAt,
    })
    return {}
  }
}
