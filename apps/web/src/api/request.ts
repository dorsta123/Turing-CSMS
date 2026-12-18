import type { Problem } from '@turing/shared'

import { ApiError, opaqueProblem } from './problem.js'

/**
 * Where the API is, relative to wherever the app is served from.
 *
 * Relative on purpose: in development Vite proxies /api to the server on 3001,
 * and in production both come from the same origin. An absolute URL would have
 * to be configured, and a misconfigured one fails only at runtime.
 */
export const API_BASE = '/api'

const parseProblem = async (response: Response): Promise<Problem> => {
  try {
    const body: unknown = await response.json()
    if (typeof body === 'object' && body != null && typeof (body as Problem).error === 'string') {
      return body as Problem
    }
  } catch {
    // Not JSON at all: a proxy's HTML error page, or an empty body.
  }
  return opaqueProblem(response.status)
}

/**
 * One request to the operator API, typed by what it answers.
 *
 * The caller states the success shape; this function's job is the part that is
 * the same every time — the headers, turning a non-2xx into an `ApiError`, and
 * tolerating a 204. The type is an assertion, not a validation: the server and
 * this app share the DTO definitions, so a mismatch is a build error there
 * rather than a surprise here.
 */
export const apiRequest = async <T>(path: string, init?: RequestInit): Promise<T> => {
  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init?.body == null ? {} : { 'Content-Type': 'application/json' }),
      ...init?.headers,
    },
  })

  if (!response.ok) throw new ApiError(response.status, await parseProblem(response))

  // 204 and 205 carry no body by definition, and calling .json() on one
  // throws. Callers of those endpoints type T as void.
  if (response.status === 204 || response.status === 205) return undefined as T

  return (await response.json()) as T
}

/** POST with a JSON body, or with no body at all. */
export const apiPost = async <T>(path: string, body?: unknown): Promise<T> =>
  apiRequest<T>(path, {
    method: 'POST',
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })

export const apiPatch = async <T>(path: string, body: unknown): Promise<T> =>
  apiRequest<T>(path, { method: 'PATCH', body: JSON.stringify(body) })
