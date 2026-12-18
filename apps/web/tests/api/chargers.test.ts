import { describe, expect, it } from 'vitest'

import * as api from '../../src/api/chargers.js'
import { fetchSettings, updateSettings } from '../../src/api/settings.js'
import { callOf, jsonResponse, stubFetch } from '../helpers/fetch.js'
import { aCharger } from '../helpers/records.js'

describe('the charger endpoints', () => {
  it('lists chargers', async () => {
    const fetchMock = stubFetch(jsonResponse({ chargers: [aCharger()] }))
    const answer = await api.fetchChargers()
    expect(callOf(fetchMock).url).toBe('/api/chargers')
    expect(answer.chargers[0]?.identity).toBe('CS-1')
  })

  it('reads one charger', async () => {
    const fetchMock = stubFetch(
      jsonResponse({ charger: aCharger(), connectors: [], configKeys: [] })
    )
    await api.fetchCharger('CS-1')
    expect(callOf(fetchMock).url).toBe('/api/chargers/CS-1')
  })

  it('creates a charger from the input it was given', async () => {
    const fetchMock = stubFetch(jsonResponse({}, 201))
    await api.createCharger({ identity: 'CS-2', connectorCount: 2, heartbeatIntervalS: 300 })
    const { url, init } = callOf(fetchMock)
    expect(url).toBe('/api/chargers')
    expect(init.method).toBe('POST')
    expect(JSON.parse(String(init.body))).toMatchObject({ identity: 'CS-2', connectorCount: 2 })
  })

  it('approves', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await api.approveCharger('CS-1')
    expect(callOf(fetchMock).url).toBe('/api/chargers/CS-1/approve')
    expect(callOf(fetchMock).init.method).toBe('POST')
  })

  it('rejects', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await api.rejectCharger('CS-1')
    expect(callOf(fetchMock).url).toBe('/api/chargers/CS-1/reject')
  })

  it('asks for a new key', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await api.reissueAuthKey('CS-1')
    expect(callOf(fetchMock).url).toBe('/api/chargers/CS-1/auth-key')
    expect(callOf(fetchMock).init.method).toBe('POST')
  })

  it('encodes the identity into the path', async () => {
    const fetchMock = stubFetch(jsonResponse({}), jsonResponse({}))
    await api.fetchCharger('CS/1')
    await api.approveCharger('a b')
    expect(callOf(fetchMock, 0).url).toBe('/api/chargers/CS%2F1')
    expect(callOf(fetchMock, 1).url).toBe('/api/chargers/a%20b/approve')
  })
})

describe('the settings endpoints', () => {
  it('reads the settings', async () => {
    const fetchMock = stubFetch(jsonResponse({ allowUnknownChargers: false }))
    await expect(fetchSettings()).resolves.toEqual({ allowUnknownChargers: false })
    expect(callOf(fetchMock).url).toBe('/api/settings')
  })

  it('changes only what it is told to change', async () => {
    const fetchMock = stubFetch(jsonResponse({ allowUnknownChargers: true }))
    await updateSettings({ allowUnknownChargers: true })
    const { init } = callOf(fetchMock)
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({ allowUnknownChargers: true })
  })

  it('can turn a setting off, not only on', async () => {
    const fetchMock = stubFetch(jsonResponse({ allowUnknownChargers: false }))
    await updateSettings({ allowUnknownChargers: false })
    expect(JSON.parse(String(callOf(fetchMock).init.body))).toEqual({
      allowUnknownChargers: false,
    })
  })

  it('sends nothing it was not given', async () => {
    const fetchMock = stubFetch(jsonResponse({ allowUnknownChargers: false }))
    await updateSettings({})
    expect(JSON.parse(String(callOf(fetchMock).init.body))).toEqual({})
  })
})
