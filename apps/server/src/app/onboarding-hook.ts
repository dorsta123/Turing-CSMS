import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'
import type { Connection } from '../ocpp/connections.js'
import type { Caller } from '../ocpp/outbound.js'
import {
  type CommandRunner,
  type RunnerOptions,
  createCommandRunner,
} from '../onboarding/command-runner.js'
import { type OnboardingReport, runOnboarding } from '../onboarding/sequence.js'

export interface OnboardingHookOptions {
  readonly db: Db
  readonly now?: () => Date
  readonly onReport?: (report: OnboardingReport) => void
  readonly onFailed?: (identity: string, cause: unknown) => void
  /** Passed to every runner this builds, so each call is announced. */
  readonly onResolved?: RunnerOptions['onResolved']
}

/**
 * Decide when a connected charger gets configured, and do it.
 *
 * Onboarding is started from two places and must behave the same from both:
 * the charger saying hello, and an operator pressing approve. This keeps the
 * live `ask` for each connected charger so that `onboardNow` — which has only
 * a charger id to go on — can find it.
 *
 * A run is only ever started for a charger whose row says it wants one. That
 * flag is what makes the decision, rather than the registration status, so
 * that re-onboarding an already-accepted charger is a matter of setting it.
 */
export const onboardingHook = (options: OnboardingHookOptions) => {
  const { db, now, onReport, onFailed, onResolved } = options
  const live = new Map<number, { connection: Connection, identity: string, run: CommandRunner }>()

  const start = (chargerId: number): boolean => {
    const connection = live.get(chargerId)
    if (connection == null) return false

    // Deliberately not awaited: onboarding is a conversation lasting several
    // round trips, and neither a BootNotification reply nor an HTTP response
    // may wait on a charger answering.
    void runOnboarding({ db, now, onReport }, chargerId, connection.run).catch((cause: unknown) => {
      onFailed?.(connection.identity, cause)
    })
    return true
  }

  return {
    /**
     * Remember a charger we can talk to.
     *
     * One runner per connection, shared by onboarding and by operator
     * commands, because the runner is the queue (§6.4): two runners for one
     * charger would be two queues, and a command could then overlap an
     * onboarding call — the very thing the queue exists to prevent.
     *
     * Called on every BootNotification, and a charger can send another on the
     * same socket — when an operator triggers one, for instance. That keeps the
     * runner it has, rather than starting a second queue beside calls still
     * waiting in the first.
     */
    attach: (connection: Connection, ask: Caller): void => {
      if (connection.chargerId === 0) return
      if (live.get(connection.chargerId)?.connection === connection) return
      live.set(connection.chargerId, {
        connection,
        identity: connection.identity,
        run: createCommandRunner({ db, chargerId: connection.chargerId, ask, now, onResolved }),
      })
    },

    /**
     * Forget a charger's connection — that one only. When a charger reconnects
     * before its old socket has finished closing, the old close must not take
     * the new connection's runner with it.
     */
    detach: (connection: Connection): void => {
      if (live.get(connection.chargerId)?.connection === connection) {
        live.delete(connection.chargerId)
      }
    },

    /** After a BootNotification: configure the charger if it is waiting for it. */
    onBooted: (connection: Connection): void => {
      if (chargerRepo.findChargerById(db, connection.chargerId)?.needsOnboarding !== true) {
        return
      }
      start(connection.chargerId)
    },

    /** For the approve route: run now if the charger is on the line. */
    onboardNow: start,

    /** The queue to a charger on the line, or undefined when it is not. */
    runnerFor: (chargerId: number): CommandRunner | undefined => live.get(chargerId)?.run,
  }
}
