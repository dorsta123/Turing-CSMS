import { vi } from 'vitest'

/** A JSON response, as fetch would give one. */
export const jsonResponse = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

/** A body that is not JSON at all — a proxy's error page, say. */
export const textResponse = (body: string, status: number): Response =>
  new Response(body, { status, headers: { 'Content-Type': 'text/html' } })

export const noContent = (): Response => new Response(null, { status: 204 })

/**
 * Replace fetch for the duration of a test.
 *
 * `restoreMocks` in the project config puts the real one back, so nothing here
 * has to remember to.
 */
export const stubFetch = (...responses: Response[]) => {
  const fetchMock = vi.fn<typeof fetch>()
  for (const response of responses) fetchMock.mockResolvedValueOnce(response)
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** A fetch that never answers, for what a screen shows while it waits. */
export const stubPendingFetch = () => {
  const fetchMock = vi.fn<typeof fetch>(async () => new Promise<Response>(() => undefined))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

/** What one recorded call asked for. */
export const callOf = (fetchMock: ReturnType<typeof stubFetch>, index = 0) => {
  const call = fetchMock.mock.calls[index]
  if (call == null) throw new Error(`fetch was not called ${index + 1} time(s)`)
  return { url: String(call[0]), init: call[1] ?? {} }
}
