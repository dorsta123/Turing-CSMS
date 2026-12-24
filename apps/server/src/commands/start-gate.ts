import { canStartCharge, type ConnectorRecord } from '@turing/shared'

/**
 * Why a start must not be sent, or null if it may be.
 *
 * The message is the reason rather than a code: it reaches an operator or an
 * agent verbatim, and "connector 1 is Charging" tells either of them what to do
 * next, where "409" does not.
 */
export const refusalToStart = (
  connectors: readonly ConnectorRecord[],
  connectorId: number
): string | null => {
  const connector = connectors.find(each => each.connectorNumber === connectorId)
  if (connector == null) return null
  return canStartCharge(connector.status)
    ? null
    : `connector ${connectorId} is ${String(connector.status)}, so no charge can start there`
}

/**
 * Why a start that named no connector must not be sent, or null if it may be.
 *
 * Connector 0 is the charge point itself rather than a socket and is excluded:
 * counting it would make a charger whose 0 reports `Unavailable` look like it
 * had one free socket when it had none.
 *
 * A charger with no connector rows at all is allowed through. That is a charger
 * we have never been told the shape of, not one we know to be busy.
 */
export const refusalToStartAnywhere = (
  connectors: readonly ConnectorRecord[]
): string | null => {
  const sockets = connectors.filter(each => each.connectorNumber > 0)
  if (sockets.length === 0) return null
  return sockets.every(each => !canStartCharge(each.status))
    ? 'no connector on this charger is free to begin a charge'
    : null
}
