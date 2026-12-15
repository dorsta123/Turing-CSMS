import { describe, expect, it } from 'vitest'

import { toFleetRows } from '../../src/fleet/rows.js'
import { aCharger, aConnector, aFleet } from '../helpers/records.js'

describe('putting each charger with its connectors', () => {
  it('has nothing to show before the fleet has loaded', () => {
    expect(toFleetRows(undefined)).toEqual([])
  })

  it('keeps the order the server gave', () => {
    const rows = toFleetRows(
      aFleet([aCharger({ id: 2, identity: 'CS-B' }), aCharger({ id: 1, identity: 'CS-A' })])
    )
    expect(rows.map(row => row.charger.identity)).toEqual(['CS-B', 'CS-A'])
  })

  it('gives each charger its own connectors', () => {
    const rows = toFleetRows(
      aFleet(
        [aCharger({ id: 1 }), aCharger({ id: 2, identity: 'CS-2' })],
        [
          aConnector({ chargerId: 1, connectorNumber: 1 }),
          aConnector({ chargerId: 2, connectorNumber: 1 }),
          aConnector({ chargerId: 2, connectorNumber: 2 }),
        ]
      )
    )
    expect(rows[0]?.connectors).toHaveLength(1)
    expect(rows[1]?.connectors.map(c => c.connectorNumber)).toEqual([1, 2])
  })

  it('leaves out connector 0, which is the charge point and not a socket', () => {
    const rows = toFleetRows(
      aFleet(
        [aCharger({ id: 1 })],
        [aConnector({ connectorNumber: 0 }), aConnector({ connectorNumber: 1 })]
      )
    )
    expect(rows[0]?.connectors.map(c => c.connectorNumber)).toEqual([1])
  })

  it('gives a charger that has reported nothing an empty list rather than nothing', () => {
    const rows = toFleetRows(aFleet([aCharger({ id: 9, identity: 'CS-9' })]))
    expect(rows[0]?.connectors).toEqual([])
  })

  it('ignores connectors belonging to no charger in the list', () => {
    const rows = toFleetRows(aFleet([aCharger({ id: 1 })], [aConnector({ chargerId: 77 })]))
    expect(rows).toHaveLength(1)
    expect(rows[0]?.connectors).toEqual([])
  })
})
