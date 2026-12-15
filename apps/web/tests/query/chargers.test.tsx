import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ChargerDetailResponse, ChargerListResponse } from '@turing/shared'
import type { ReactNode } from 'react'
import { beforeEach, describe, expect, it } from 'vitest'

import {
  useApproveCharger,
  useCharger,
  useChargers,
  useCreateCharger,
  useReissueAuthKey,
  useRejectCharger,
} from '../../src/query/chargers.js'
import { useSettings, useUpdateSettings } from '../../src/query/settings.js'
import { queryKeys } from '../../src/query/keys.js'
import { callOf, jsonResponse, stubFetch } from '../helpers/fetch.js'
import { aCharger, aFleet } from '../helpers/records.js'
import { testQueryClient } from '../helpers/render.js'

let client: QueryClient

beforeEach(() => {
  client = testQueryClient()
})

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
)

const listed = (): ChargerListResponse | undefined =>
  client.getQueryData<ChargerListResponse>(queryKeys.chargerList)

describe('reading chargers', () => {
  it('fetches the fleet', async () => {
    stubFetch(jsonResponse(aFleet([aCharger()])))
    const { result } = renderHook(() => useChargers(), { wrapper })
    await waitFor(() => expect(result.current.data?.chargers).toHaveLength(1))
  })

  it('surfaces a refusal as an error', async () => {
    stubFetch(jsonResponse({ error: 'nope' }, 500))
    const { result } = renderHook(() => useChargers(), { wrapper })
    await waitFor(() => expect(result.current.error?.message).toBe('nope'))
  })

  it('fetches one charger', async () => {
    stubFetch(jsonResponse({ charger: aCharger(), connectors: [], configKeys: [] }))
    const { result } = renderHook(() => useCharger('CS-1'), { wrapper })
    await waitFor(() => expect(result.current.data?.charger.identity).toBe('CS-1'))
  })

  it('asks for nothing until the route knows which charger', () => {
    const fetchMock = stubFetch(jsonResponse({}))
    renderHook(() => useCharger(undefined), { wrapper })
    renderHook(() => useCharger(''), { wrapper })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('deciding a charger’s fate', () => {
  const openFleetWith = (...chargers: ChargerListResponse['chargers']) => {
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet(chargers))
  }

  it('writes the approved charger straight into the cache', async () => {
    openFleetWith(aCharger({ registrationStatus: 'Pending' }))
    stubFetch(
      jsonResponse({ charger: aCharger({ registrationStatus: 'Accepted' }), onboardingStarted: true })
    )

    const { result } = renderHook(() => useApproveCharger(), { wrapper })
    result.current.mutate('CS-1')

    await waitFor(() => expect(listed()?.chargers[0]?.registrationStatus).toBe('Accepted'))
  })

  it('says whether onboarding began', async () => {
    stubFetch(jsonResponse({ charger: aCharger(), onboardingStarted: false }))
    const { result } = renderHook(() => useApproveCharger(), { wrapper })
    result.current.mutate('CS-1')
    await waitFor(() => expect(result.current.data?.onboardingStarted).toBe(false))
  })

  it('writes the rejected charger into the cache', async () => {
    openFleetWith(aCharger({ registrationStatus: 'Pending' }))
    stubFetch(jsonResponse({ charger: aCharger({ registrationStatus: 'Rejected' }) }))

    const { result } = renderHook(() => useRejectCharger(), { wrapper })
    result.current.mutate('CS-1')

    await waitFor(() => expect(listed()?.chargers[0]?.registrationStatus).toBe('Rejected'))
  })

  it('does not retry a decision that may already have been taken', async () => {
    const fetchMock = stubFetch(jsonResponse({ error: 'boom' }, 503))
    const { result } = renderHook(() => useApproveCharger(), { wrapper })
    result.current.mutate('CS-1')
    await waitFor(() => expect(result.current.isError).toBe(true))
    expect(fetchMock).toHaveBeenCalledTimes(1)
  })
})

describe('creating a charger', () => {
  it('returns the key, once', async () => {
    stubFetch(
      jsonResponse(
        { identity: 'CS-2', authKey: 'secret', websocketUrl: 'ws://host/CS-2', charger: aCharger({ id: 2, identity: 'CS-2' }) },
        201
      )
    )

    const { result } = renderHook(() => useCreateCharger(), { wrapper })
    result.current.mutate({ identity: 'CS-2', connectorCount: 1, heartbeatIntervalS: 300 })

    await waitFor(() => expect(result.current.data?.authKey).toBe('secret'))
  })

  it('puts the new charger in the cache without waiting for its own event', async () => {
    client.setQueryData<ChargerListResponse>(queryKeys.chargerList, aFleet([aCharger()]))
    stubFetch(
      jsonResponse({ charger: aCharger({ connectorCount: 4 }), authKey: 'k', identity: 'CS-1', websocketUrl: 'ws://h' }, 201)
    )

    const { result } = renderHook(() => useCreateCharger(), { wrapper })
    result.current.mutate({ identity: 'CS-1', connectorCount: 4, heartbeatIntervalS: 300 })

    await waitFor(() => expect(listed()?.chargers[0]?.connectorCount).toBe(4))
  })
})

describe('re-issuing a key', () => {
  it('gives the new key back', async () => {
    stubFetch(
      jsonResponse({ identity: 'CS-1', authKey: 'brand-new', websocketUrl: 'ws://h', charger: aCharger() })
    )
    const { result } = renderHook(() => useReissueAuthKey(), { wrapper })
    result.current.mutate('CS-1')
    await waitFor(() => expect(result.current.data?.authKey).toBe('brand-new'))
  })

  it('keeps the key out of the cache', async () => {
    client.setQueryData<ChargerDetailResponse>(queryKeys.charger('CS-1'), {
      charger: aCharger(),
      connectors: [],
      configKeys: [],
    })
    stubFetch(
      jsonResponse({ identity: 'CS-1', authKey: 'brand-new', websocketUrl: 'ws://h', charger: aCharger() })
    )

    const { result } = renderHook(() => useReissueAuthKey(), { wrapper })
    result.current.mutate('CS-1')

    await waitFor(() => expect(result.current.isSuccess).toBe(true))
    expect(JSON.stringify(client.getQueryData(queryKeys.charger('CS-1')))).not.toContain(
      'brand-new'
    )
  })
})

describe('the settings hooks', () => {
  it('reads the settings', async () => {
    stubFetch(jsonResponse({ allowUnknownChargers: true }))
    const { result } = renderHook(() => useSettings(), { wrapper })
    await waitFor(() => expect(result.current.data?.allowUnknownChargers).toBe(true))
  })

  it('writes back what the server now believes', async () => {
    client.setQueryData(queryKeys.settings, { allowUnknownChargers: false })
    const fetchMock = stubFetch(jsonResponse({ allowUnknownChargers: true }))

    const { result } = renderHook(() => useUpdateSettings(), { wrapper })
    result.current.mutate({ allowUnknownChargers: true })

    await waitFor(() =>
      expect(client.getQueryData(queryKeys.settings)).toEqual({ allowUnknownChargers: true })
    )
    expect(JSON.parse(String(callOf(fetchMock).init.body))).toEqual({ allowUnknownChargers: true })
  })
})
