import type { Problem } from '@turing/shared'

/**
 * A request the server answered, and refused.
 *
 * Carried as a class rather than a returned union because TanStack Query's
 * error channel is a throw: a hook that returned a failure as data would have
 * to re-teach every caller what "data" means.
 *
 * `details` is kept apart from `message` because a form needs them apart — the
 * message goes in a toast, each detail against the input it names.
 */
export class ApiError extends Error {
  readonly status: number
  readonly details: NonNullable<Problem['details']>

  constructor(status: number, problem: Problem) {
    super(problem.error)
    this.name = 'ApiError'
    this.status = status
    this.details = problem.details ?? []
  }

  /** True when retrying the same request cannot possibly answer differently. */
  get isClientFault(): boolean {
    return this.status >= 400 && this.status < 500
  }

  /** The complaint about one field, if the server made one. */
  detailFor(path: string): string | undefined {
    return this.details.find(detail => detail.path === path)?.message
  }
}

/**
 * What to show when the server said nothing usable.
 *
 * A proxy, a crash before the handler, or a body that is not JSON all land
 * here. The status is kept so the UI can still distinguish 502 from 404.
 */
export const opaqueProblem = (status: number): Problem => ({
  error: `the server answered ${status} and nothing we could read`,
})
