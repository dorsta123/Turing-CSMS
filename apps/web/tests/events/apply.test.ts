import { QueryClient } from '@tanstack/react-query'
import type { ChargerListResponse, CsmsEvent } from '@turing/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { applyEvent } from '../../src/events/apply.js'
import { queryKeys } from '../../src/query/keys.js'
import { aCharger, aFleet } from '../helpers/records.js'

let client: QueryClient

beforeEach(() => {
  client = new QueryClient()
  client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))
})

const listed = (): ChargerListResponse | undefined =>
  client.getQueryData<ChargerListResponse>(queryKeys.chargerList)

describe('folding an event into the cache', () => {
  it('writes the record an update carries', () => {
    applyEvent(client, {
      type: 'charger.updated',
      at: 'now',
      charger: aCharger({ registrationStatus: 'Pending' }),
    })
    expect(listed()?.chargers[0]?.registrationStatus).toBe('Pending')
  })

  it('refetches a charger whose connector reported', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    applyEvent(client, {
      type: 'connector.status_changed',
      at: 'now',
      chargerId: 1,
      identity: 'CS-1',
      connectorNumber: 1,
      status: 'Charging',
      errorCode: 'NoError',
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.charger('CS-1') })
  })
})

describe('the events that change nothing cached', () => {
  const inert: CsmsEvent[] = [
    { type: 'charger.connected', at: 'now', chargerId: 1, identity: 'CS-1' },
    { type: 'charger.disconnected', at: 'now', chargerId: 1, identity: 'CS-1', because: 'socket' },
    {
      type: 'command.resolved',
      at: 'now',
      commandId: 1,
      chargerId: 1,
      action: 'GetConfiguration',
      status: 'Accepted',
      durationMs: 12,
    },
    { type: 'ocpp.message', at: 'now', identity: 'CS-1', direction: 'in', raw: '[2,"1","X",{}]' },
    { type: 'stream.lagged', at: 'now', dropped: 4 },
  ]

  it.each(inert)('leaves the cache alone for $type', event => {
    const before = listed()
    const invalidate = vi.spyOn(client, 'invalidateQueries')

    applyEvent(client, event)

    expect(listed()).toBe(before)
    expect(invalidate).not.toHaveBeenCalled()
  })

  it('does not act on a connect, because the update that follows carries the row', () => {
    // The server publishes charger.connected and then charger.updated. Acting
    // on the first as well would write the same change twice, from less.
    applyEvent(client, { type: 'charger.connected', at: 'now', chargerId: 1, identity: 'CS-1' })
    expect(listed()?.chargers[0]?.connectionStatus).toBe('Online')

    applyEvent(client, {
      type: 'charger.updated',
      at: 'now',
      charger: aCharger({ connectionStatus: 'Offline' }),
    })
    expect(listed()?.chargers[0]?.connectionStatus).toBe('Offline')
  })
})
