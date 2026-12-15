import { describe, expect, it } from 'vitest'

import { ApiError } from '../../src/api/problem.js'
import { MAX_ATTEMPTS, createQueryClient } from '../../src/query/client.js'

type Retry = (failureCount: number, error: unknown) => boolean

const retryPolicy = (): Retry => {
  const retry = createQueryClient().getDefaultOptions().queries?.retry
  if (typeof retry !== 'function') throw new Error('queries have no retry function')
  return retry as Retry
}

describe('what is worth trying again', () => {
  it('does not retry what the server has already considered and refused', () => {
    const retry = retryPolicy()
    expect(retry(0, new ApiError(404, { error: 'no such charger' }))).toBe(false)
    expect(retry(0, new ApiError(400, { error: 'bad input' }))).toBe(false)
    expect(retry(0, new ApiError(409, { error: 'already exists' }))).toBe(false)
  })

  it('retries a server fault', () => {
    expect(retryPolicy()(0, new ApiError(500, { error: 'boom' }))).toBe(true)
    expect(retryPolicy()(0, new ApiError(503, { error: 'boom' }))).toBe(true)
  })

  it('retries a request that never arrived', () => {
    expect(retryPolicy()(0, new TypeError('Failed to fetch'))).toBe(true)
  })

  it('gives up eventually', () => {
    const retry = retryPolicy()
    expect(retry(MAX_ATTEMPTS - 1, new Error('boom'))).toBe(true)
    expect(retry(MAX_ATTEMPTS, new Error('boom'))).toBe(false)
  })
})

describe('the rest of the policy', () => {
  it('never retries a mutation, because it may already have happened', () => {
    expect(createQueryClient().getDefaultOptions().mutations?.retry).toBe(false)
  })

  it('leans on the live stream rather than on polling', () => {
    const queries = createQueryClient().getDefaultOptions().queries
    expect(queries?.refetchInterval).toBeUndefined()
    expect(queries?.staleTime).toBeGreaterThan(0)
  })

  it('refetches when a tab comes back, to recover from a stream that was down', () => {
    expect(createQueryClient().getDefaultOptions().queries?.refetchOnWindowFocus).toBe(true)
  })
})
