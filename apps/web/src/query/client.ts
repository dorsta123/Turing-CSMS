import { QueryClient } from '@tanstack/react-query'

import { ApiError } from '../api/problem.js'

/** Give up after this many tries at something that could still succeed. */
export const MAX_ATTEMPTS = 3

/**
 * Retry only what retrying could fix.
 *
 * A 404 or a 400 is the server's considered answer: asking again gets the same
 * one, three times as slowly, and leaves a form's error message flickering in
 * the meantime. A 5xx or a dropped connection is worth another try.
 */
const retry = (failureCount: number, error: unknown): boolean => {
  if (error instanceof ApiError && error.isClientFault) return false
  return failureCount < MAX_ATTEMPTS
}

/**
 * The app's cache policy.
 *
 * `staleTime` is generous because the live event stream is what keeps this
 * cache honest: the server pushes every charger change, so a refetch on an
 * interval would mostly re-fetch what we already know. The refetch on window
 * focus stays, as the one cheap way to recover from a stream that was down
 * while the tab was in the background.
 */
export const createQueryClient = (): QueryClient =>
  new QueryClient({
    defaultOptions: {
      queries: { retry, staleTime: 30_000, refetchOnWindowFocus: true },
      mutations: { retry: false },
    },
  })
