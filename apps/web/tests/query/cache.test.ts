import { QueryClient } from '@tanstack/react-query'
import type { ChargerDetailResponse, ChargerListResponse } from '@turing/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { noteConnectorChange, putCharger } from '../../src/query/cache.js'
import { queryKeys } from '../../src/query/keys.js'
import { aCharger, aConnector, aFleet } from '../helpers/records.js'

let client: QueryClient

beforeEach(() => {
  client = new QueryClient()
})

const listIn = (): ChargerListResponse | undefined =>
  client.getQueryData<ChargerListResponse>(queryKeys.chargerList)

const detailIn = (identity: string): ChargerDetailResponse | undefined =>
  client.getQueryData<ChargerDetailResponse>(queryKeys.charger(identity))

describe('writing a charger into the cache', () => {
  it('replaces the row it is about', () => {
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger(), aCharger({ id: 2, identity: 'CS-2' })]))

    putCharger(client, aCharger({ registrationStatus: 'Pending' }))

    expect(listIn()?.chargers.map(c => c.registrationStatus)).toEqual(['Pending', 'Accepted'])
  })

  it('leaves the other rows alone', () => {
    const other = aCharger({ id: 2, identity: 'CS-2' })
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger(), other]))

    putCharger(client, aCharger({ connectionStatus: 'Offline' }))

    expect(listIn()?.chargers[1]).toBe(other)
  })

  it('matches on id, not on identity', () => {
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))

    putCharger(client, aCharger({ identity: 'CS-RENAMED' }))

    expect(listIn()?.chargers.map(c => c.identity)).toEqual(['CS-RENAMED'])
  })

  it('refetches the list for a charger it has never seen, rather than guessing where it goes', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))
    const before = listIn()

    putCharger(client, aCharger({ id: 2, identity: 'CS-2' }))

    // The held list is not touched at all: rewriting it would hand every
    // subscriber a new object describing exactly the same fleet.
    expect(listIn()).toBe(before)
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.chargerList })
  })

  it('refetches the list when there is no list yet', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    putCharger(client, aCharger())
    expect(listIn()).toBeUndefined()
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.chargerList })
  })

  it('does not refetch the list when the row was already in it', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))

    putCharger(client, aCharger({ connectionStatus: 'Offline' }))

    expect(invalidate).not.toHaveBeenCalled()
  })

  it('updates the detail screen it is open on', () => {
    client.setQueryData<ChargerDetailResponse>(queryKeys.charger('CS-1'), {
      charger: aCharger(),
      connectors: [aConnector()],
      configKeys: [],
    })

    putCharger(client, aCharger({ connectionStatus: 'Offline' }))

    expect(detailIn('CS-1')?.charger.connectionStatus).toBe('Offline')
  })

  it('leaves a detail screen’s connectors and configuration untouched', () => {
    const connectors = [aConnector()]
    client.setQueryData<ChargerDetailResponse>(queryKeys.charger('CS-1'), {
      charger: aCharger(),
      connectors,
      configKeys: [],
    })

    putCharger(client, aCharger({ connectionStatus: 'Offline' }))

    expect(detailIn('CS-1')?.connectors).toBe(connectors)
  })

  it('does not invent a detail entry for a screen nobody opened', () => {
    putCharger(client, aCharger())
    expect(detailIn('CS-1')).toBeUndefined()
  })

  it('writes the record whole rather than merging it', () => {
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger({ firmwareVersion: '1.10.1' })]))

    putCharger(client, aCharger({ firmwareVersion: null }))

    expect(listIn()?.chargers[0]?.firmwareVersion).toBeNull()
  })
})

describe('noting that a connector changed', () => {
  it('refetches that charger, because the event has no reported-at of its own', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    noteConnectorChange(client, 'CS-1')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.charger('CS-1') })
  })

  it('refetches the fleet too, because the fleet shows connector chips', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    noteConnectorChange(client, 'CS-1')
    expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.chargerList })
  })

  it('names the two rather than refetching every charger ever opened', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    noteConnectorChange(client, 'CS-1')
    // Not the shared `chargers` prefix: that would also refetch the detail of
    // every other charger a tab had visited.
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.chargers })
    expect(invalidate).toHaveBeenCalledTimes(2)
  })
})

describe('the cache keys', () => {
  it('keeps a detail from being invalidated whenever the list is', async () => {
    // Asserted through the cache rather than by comparing key arrays: what
    // matters is that refetching the fleet does not refetch every charger
    // screen ever opened, and that is a question only the client can answer.
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))
    client.setQueryData<ChargerDetailResponse>(queryKeys.charger('CS-1'), {
      charger: aCharger(),
      connectors: [],
      configKeys: [],
    })

    await client.invalidateQueries({ queryKey: queryKeys.chargerList })

    expect(client.getQueryState(queryKeys.chargerList)?.isInvalidated).toBe(true)
    expect(client.getQueryState(queryKeys.charger('CS-1'))?.isInvalidated).toBe(false)
  })

  it('cannot be collided with by a charger called "list"', () => {
    // The identity pattern allows it, so a charger may genuinely be named
    // `list`. With the detail key one segment shorter, that charger's screen
    // and the fleet would be the same cache entry, and each would overwrite the
    // other's data.
    expect(queryKeys.charger('list')).not.toEqual(Array.from(queryKeys.chargerList))
    expect(queryKeys.charger('list')).toHaveLength(queryKeys.chargerList.length + 1)
  })

  it('keeps both under one root, so everything about chargers can be dropped at once', () => {
    expect(queryKeys.chargerList[0]).toBe(queryKeys.chargers[0])
    expect(queryKeys.charger('CS-1')[0]).toBe(queryKeys.chargers[0])
  })
})
