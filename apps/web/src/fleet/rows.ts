import type { ChargerListResponse, ChargerRecord, ConnectorRecord } from '@turing/shared'

/** A charger and its connectors, as one row of the fleet table. */
export interface FleetRow {
  readonly charger: ChargerRecord
  readonly connectors: readonly ConnectorRecord[]
}

/**
 * Put each charger's connectors with it.
 *
 * The response carries them flat, so this is the one place that knows how to
 * put them back together. Connector 0 is dropped: it is the charge point
 * itself, not a socket, and showing it in a row of sockets makes a
 * single-socket charger look like it has two.
 */
export const toFleetRows = (response: ChargerListResponse | undefined): FleetRow[] => {
  if (response == null) return []

  const byCharger = new Map<number, ConnectorRecord[]>()
  for (const connector of response.connectors) {
    if (connector.connectorNumber === 0) continue
    const held = byCharger.get(connector.chargerId)
    if (held == null) byCharger.set(connector.chargerId, [connector])
    else held.push(connector)
  }

  return response.chargers.map(charger => ({
    charger,
    connectors: byCharger.get(charger.id) ?? [],
  }))
}
