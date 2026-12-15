import { QueryClient } from '@tanstack/react-query'
import type { ChargerDetailResponse, ChargerListResponse } from '@turing/shared'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { noteConnectorChange, putCharger } from '../../src/query/cache.js'
import { queryKeys } from '../../src/query/keys.js'
import { aCharger, aConnector } from '../helpers/records.js'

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
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, {
      chargers: [aCharger(), aCharger({ id: 2, identity: 'CS-2' })],
    })

    putCharger(client, aCharger({ registrationStatus: 'Pending' }))

    expect(listIn()?.chargers.map(c => c.registrationStatus)).toEqual(['Pending', 'Accepted'])
  })

  it('leaves the other rows alone', () => {
    const other = aCharger({ id: 2, identity: 'CS-2' })
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, {
      chargers: [aCharger(), other],
    })

    putCharger(client, aCharger({ connectionStatus: 'Offline' }))

    expect(listIn()?.chargers[1]).toBe(other)
  })

  it('matches on id, not on identity', () => {
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, { chargers: [aCharger()] })

    putCharger(client, aCharger({ identity: 'CS-RENAMED' }))

    expect(listIn()?.chargers.map(c => c.identity)).toEqual(['CS-RENAMED'])
  })

  it('refetches the list for a charger it has never seen, rather than guessing where it goes', async () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, { chargers: [aCharger()] })

    putCharger(client, aCharger({ id: 2, identity: 'CS-2' }))

    expect(listIn()?.chargers).toHaveLength(1)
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
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, { chargers: [aCharger()] })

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
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, {
      chargers: [aCharger({ firmwareVersion: '1.10.1' })],
    })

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

  it('refetches only that charger', () => {
    const invalidate = vi.spyOn(client, 'invalidateQueries')
    noteConnectorChange(client, 'CS-1')
    expect(invalidate).not.toHaveBeenCalledWith({ queryKey: queryKeys.chargerList })
  })
})

describe('the cache keys', () => {
  it('keeps a detail from being invalidated whenever the list is', () => {
    // The list key must not be a prefix of a detail key, or refetching the
    // fleet would refetch every charger screen ever opened.
    expect(queryKeys.charger('CS-1').slice(0, queryKeys.chargerList.length)).not.toEqual(
      Array.from(queryKeys.chargerList)
    )
  })

  it('keeps both under one root, so everything about chargers can be dropped at once', () => {
    expect(queryKeys.chargerList[0]).toBe(queryKeys.chargers[0])
    expect(queryKeys.charger('CS-1')[0]).toBe(queryKeys.chargers[0])
  })
})
