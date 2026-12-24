import type { CommandResolution } from '@turing/shared'

import type { Db } from '../db/open.js'
import { commandRepo } from '../db/repo/index.js'
import { OcppError } from '../ocpp/errors.js'
import type { Caller } from '../ocpp/outbound.js'

export interface CommandResult {
  readonly status: CommandResolution
  readonly payload: Record<string, unknown>
  readonly errorCode?: string
  readonly errorDescription?: string
  /** The commands row, so a caller can show the operator what happened. */
  readonly commandId: number
}

export interface RunOptions {
  readonly onboardingRunId?: string
  /**
   * Told the command's row id as soon as it is queued — synchronously, before
   * the call returns its promise — so an HTTP handler can answer with the id
   * without waiting for the charger, or for the calls queued ahead of it.
   */
  readonly onQueued?: (commandId: number) => void
  /**
   * Dispatch onto a row that already exists instead of opening a new one.
   *
   * For a command a person approved: the row was written when it was proposed,
   * and the id answered then is the one whoever sent it is following. Opening a
   * second row here would strand that id and show the charger's history twice.
   */
  readonly adoptCommandId?: number
}

export type CommandRunner = (
  action: string,
  payload?: Record<string, unknown>,
  options?: RunOptions
) => Promise<CommandResult>

/**
 * A charger's answer, read as an outcome.
 *
 * Most OCPP responses carry a `status`, and `Rejected` there means the charger
 * understood and declined — which is a different thing from a call that
 * failed. Responses with no status at all (GetConfiguration, for one) count as
 * Accepted, because answering is the whole of what they do.
 */
const outcomeOf = (payload: Record<string, unknown>): 'Accepted' | 'Rejected' =>
  payload.status === 'Rejected' ? 'Rejected' : 'Accepted'

const isTimeout = (error: OcppError): boolean =>
  error.code === 'GenericError' && error.message.includes('not answered within')

export interface RunnerOptions {
  readonly db: Db
  readonly chargerId: number
  readonly ask: Caller
  readonly now?: () => Date
  /** Called once a call has been recorded as finished, however it finished. */
  readonly onResolved?: (result: CommandResult & {
    readonly action: string
    readonly chargerId: number
    readonly durationMs: number
  }) => void
}

/**
 * Send calls to one charger, one at a time, and record every one.
 *
 * Two deliberate properties:
 *
 * Calls are serialised with a queue of depth one (§6.4). Some chargers
 * mishandle concurrent in-flight calls — they answer the wrong messageId, or
 * drop one — and a CSMS that overlaps its requests cannot tell that apart from
 * a charger that is simply broken.
 *
 * Nothing a charger does is thrown. The onboarding sequence is best-effort by
 * design: a charger that answers NotSupported to a configuration key must
 * still finish onboarding, so a failure has to be a value the caller can read
 * rather than an exception that abandons the run. A failure to write the
 * command row is a different thing — that is ours, not the charger's, and it
 * is raised. It still must not take the rest of the queue with it, which is
 * why the queue chains on settlement.
 */
export const createCommandRunner = (options: RunnerOptions): CommandRunner => {
  const { db, chargerId, ask, now = () => new Date(), onResolved } = options

  // The tail of the queue. Each call chains onto the previous one's
  // settlement, so nothing starts until the call before it has finished.
  let queue: Promise<unknown> = Promise.resolve()

  return async (action, payload = {}, runOptions = {}) => {
    // Opened at queue time, not when the call goes out, and before anything is
    // awaited: the id exists the moment the command does, and a command stuck
    // behind a slow one is visibly Pending rather than invisible.
    const commandId =
      runOptions.adoptCommandId ??
      commandRepo.openCommand(db, {
        chargerId,
        action,
        requestPayload: payload,
        onboardingRunId: runOptions.onboardingRunId,
        at: now(),
      })
    runOptions.onQueued?.(commandId)

    const run = async (): Promise<CommandResult> => {
      // Timed from when the call goes out: time spent queued is ours, not the
      // charger's, and durationMs is read as how long the charger took.
      const startedAt = now()

      const finish = (result: Omit<CommandResult, 'commandId'>): CommandResult => {
        const at = now()
        const durationMs = at.getTime() - startedAt.getTime()
        commandRepo.resolveCommand(db, commandId, {
          status: result.status,
          responsePayload: result.status === 'Error' ? undefined : result.payload,
          errorCode: result.errorCode,
          errorDescription: result.errorDescription,
          durationMs,
          at,
        })
        // After the row is written, never before: an operator told a command
        // finished must be able to read it back.
        onResolved?.({ ...result, commandId, action, chargerId, durationMs })
        return { ...result, commandId }
      }

      try {
        const answer = await ask(action, payload)
        return finish({ status: outcomeOf(answer), payload: answer })
      } catch (cause) {
        if (cause instanceof OcppError) {
          return finish({
            status: isTimeout(cause) ? 'TimedOut' : 'Error',
            payload: {},
            errorCode: cause.code,
            errorDescription: cause.message,
          })
        }
        return finish({
          status: 'Error',
          payload: {},
          errorCode: 'InternalError',
          errorDescription: cause instanceof Error ? cause.message : String(cause),
        })
      }
    }

    // `queue.then(run, run)` rather than `await queue`: a rejected predecessor
    // must not stop the calls behind it, and run() itself never rejects.
    const mine = queue.then(run, run)
    queue = mine
    return await mine
  }
}
