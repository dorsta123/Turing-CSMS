import { describe, expect, it } from 'vitest'

import { ApiError } from '../../src/api/problem.js'
import { API_BASE, apiPatch, apiPost, apiRequest } from '../../src/api/request.js'
import { callOf, jsonResponse, noContent, stubFetch, textResponse } from '../helpers/fetch.js'

describe('asking the API for something', () => {
  it('asks the path under the API base', async () => {
    const fetchMock = stubFetch(jsonResponse({ chargers: [] }))
    await apiRequest('/chargers')
    expect(callOf(fetchMock).url).toBe(`${API_BASE}/chargers`)
  })

  it('returns the parsed body', async () => {
    stubFetch(jsonResponse({ chargers: [{ id: 7 }] }))
    await expect(apiRequest('/chargers')).resolves.toEqual({ chargers: [{ id: 7 }] })
  })

  it('asks for JSON back', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await apiRequest('/settings')
    expect(callOf(fetchMock).init.headers).toMatchObject({ Accept: 'application/json' })
  })

  it('declares a JSON body only when it sends one', async () => {
    const fetchMock = stubFetch(jsonResponse({}), jsonResponse({}))
    await apiPost('/chargers', { identity: 'CS-1' })
    await apiPost('/chargers/CS-1/approve')
    expect(callOf(fetchMock, 0).init.headers).toMatchObject({
      'Content-Type': 'application/json',
    })
    expect(callOf(fetchMock, 1).init.headers).not.toHaveProperty('Content-Type')
  })

  it('sends no body at all when there is nothing to send', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await apiPost('/chargers/CS-1/approve')
    expect(callOf(fetchMock).init.body).toBeUndefined()
  })

  it('lets the caller override a header', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await apiRequest('/settings', { headers: { Accept: 'text/plain' } })
    expect(callOf(fetchMock).init.headers).toMatchObject({ Accept: 'text/plain' })
  })

  it('posts with the method and body it was given', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await apiPost('/chargers', { identity: 'CS-1' })
    const { init } = callOf(fetchMock)
    expect(init.method).toBe('POST')
    expect(init.body).toBe(JSON.stringify({ identity: 'CS-1' }))
  })

  it('patches with the method and body it was given', async () => {
    const fetchMock = stubFetch(jsonResponse({}))
    await apiPatch('/settings', { allowUnknownChargers: true })
    const { init } = callOf(fetchMock)
    expect(init.method).toBe('PATCH')
    expect(init.body).toBe(JSON.stringify({ allowUnknownChargers: true }))
  })

  it('gives back nothing for a response that carries nothing', async () => {
    stubFetch(noContent())
    await expect(apiRequest('/whatever')).resolves.toBeUndefined()
  })
})

describe('when the API refuses', () => {
  it('throws what the server said', async () => {
    stubFetch(jsonResponse({ error: "no charger called 'CS-9'" }, 404))
    await expect(apiRequest('/chargers/CS-9')).rejects.toThrow("no charger called 'CS-9'")
  })

  it('carries the status', async () => {
    stubFetch(jsonResponse({ error: 'nope' }, 409))
    await expect(apiRequest('/chargers')).rejects.toMatchObject({ status: 409 })
  })

  it('carries the field-level complaints', async () => {
    stubFetch(
      jsonResponse(
        {
          error: 'bad',
          details: [
            { path: 'connectorCount', message: 'must be at least 1' },
            { path: 'identity', message: 'identity must be 1-64 chars' },
          ],
        },
        400
      )
    )
    const error = await apiRequest('/chargers').catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(ApiError)
    // Asked about the second field, so answering with the first is not enough.
    expect((error as ApiError).detailFor('identity')).toBe('identity must be 1-64 chars')
    expect((error as ApiError).detailFor('connectorCount')).toBe('must be at least 1')
    expect((error as ApiError).detailFor('vendor')).toBeUndefined()
  })

  it('has no details when the server gave none', async () => {
    stubFetch(jsonResponse({ error: 'nope' }, 404))
    const error = (await apiRequest('/chargers').catch((caught: unknown) => caught)) as ApiError
    expect(error.details).toEqual([])
    expect(error.detailFor('identity')).toBeUndefined()
  })

  it('says so plainly when the body is not JSON', async () => {
    stubFetch(textResponse('<html>502 Bad Gateway</html>', 502))
    await expect(apiRequest('/chargers')).rejects.toThrow('the server answered 502')
  })

  it('says so plainly when the body is JSON but not a problem', async () => {
    stubFetch(jsonResponse({ something: 'else' }, 500))
    await expect(apiRequest('/chargers')).rejects.toThrow('the server answered 500')
  })

  it('distinguishes our fault from the server’s', async () => {
    stubFetch(jsonResponse({ error: 'nope' }, 404), jsonResponse({ error: 'nope' }, 503))
    const ours = (await apiRequest('/a').catch((caught: unknown) => caught)) as ApiError
    const theirs = (await apiRequest('/b').catch((caught: unknown) => caught)) as ApiError
    expect(ours.isClientFault).toBe(true)
    expect(theirs.isClientFault).toBe(false)
  })
})
