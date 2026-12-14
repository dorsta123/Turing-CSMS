import { chargerAuthorizer } from '../auth/charger-authorizer.js'
import type { Db } from '../db/open.js'
import type { Connection } from '../ocpp/connections.js'
import type { Listener } from '../ocpp/listener.js'
import { type OcppServerOptions, startOcppServer } from '../ocpp/start.js'
import type { WireLogger } from '../ocpp/wire-log.js'
import type { OnboardingReport } from '../onboarding/sequence.js'
import { registryHandlers } from '../registry/handlers.js'
import { presence, touchOnEveryFrame } from '../registry/presence.js'
import { type Watchdog, startWatchdog } from '../registry/watchdog.js'
import { type ApiDeps } from '../api/index.js'
import { onboardingHook } from './onboarding-hook.js'
import type { CsmsEvents } from './events.js'

export interface CsmsOptions {
  readonly db: Db
  readonly log?: WireLogger
  readonly now?: () => Date
  readonly events?: CsmsEvents
  /** Passed through to the listener: port, host, basePath, callTimeoutMs. */
  readonly ocpp?: Pick<OcppServerOptions, 'port' | 'host' | 'basePath' | 'callTimeoutMs'>
  readonly sweepEveryMs?: number
}

export interface Csms {
  readonly listener: Listener
  readonly watchdog: Watchdog
  /** What the operator API needs; the process supplies the rest. */
  readonly apiDeps: Omit<ApiDeps, 'websocketUrlFor'>
  readonly close: () => Promise<void>
}

/**
 * Everything Phase 1 is, wired together.
 *
 * This is the only file that knows how the parts fit: the pieces themselves
 * take what they need as arguments and none of them reaches for a database or
 * a socket on its own. That is what lets every one of them be tested against
 * an in-memory database with no server running at all.
 */
export const startCsms = async (options: CsmsOptions): Promise<Csms> => {
  const { db, log, now, events, sweepEveryMs } = options

  const here = presence({ db, now })
  const onboarding = onboardingHook({
    db,
    now,
    onReport: events?.onOnboardingReport,
    onFailed: events?.onOnboardingFailed,
  })

  const listener = await startOcppServer({
    ...options.ocpp,
    log,
    authorize: chargerAuthorizer({ db }),
    handlers: registryHandlers({
      db,
      now,
      onBoot: events?.onBoot,
      onSkew: events?.onSkew,
      onMismatch: events?.onConnectorMismatch,
    }),
    // §4: every inbound frame counts as a sign of life, not only heartbeats.
    logFor: (connection: Connection, wire: WireLogger) =>
      touchOnEveryFrame({ db, now, chargerId: connection.chargerId, log: wire }),
    onConnect: here.onConnect,
    onDisconnect: connection => {
      onboarding.detach(connection)
      here.onDisconnect(connection)
    },
    onBooted: (connection, ask) => {
      // Attached here rather than on connect: `ask` is only useful once the
      // charger has been answered, and a charger that never boots has nothing
      // worth asking anyway.
      onboarding.attach(connection, ask)
      onboarding.onBooted(connection)
    },
  })

  const watchdog = startWatchdog({
    db,
    now,
    sweepEveryMs,
    onWentOffline: events?.onWentOffline,
  })

  return {
    listener,
    watchdog,
    apiDeps: { db, onboardNow: onboarding.onboardNow },
    close: async () => {
      watchdog.stop()
      await listener.close()
    },
  }
}

export type { OnboardingReport }
