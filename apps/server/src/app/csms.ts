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
import { type EventBus, createEventBus } from '../events/bus.js'
import { publishFrames } from '../events/frame-events.js'
import { createPublisher } from '../events/publish.js'
import { onboardingHook } from './onboarding-hook.js'
import type { CsmsEvents } from './events.js'
import { withPublishing } from './hooks.js'

export interface CsmsOptions {
  readonly db: Db
  readonly log?: WireLogger
  readonly now?: () => Date
  readonly events?: CsmsEvents
  /** Passed through to the listener: port, host, basePath, callTimeoutMs. */
  readonly ocpp?: Pick<OcppServerOptions, 'port' | 'host' | 'basePath' | 'callTimeoutMs'>
  readonly sweepEveryMs?: number
  /** Supply one to watch the stream in a test; otherwise one is made here. */
  readonly bus?: EventBus
  readonly framesPerSecond?: number
}

export interface Csms {
  readonly listener: Listener
  readonly watchdog: Watchdog
  readonly bus: EventBus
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
  const { db, log, now, events, sweepEveryMs, framesPerSecond } = options

  const bus = options.bus ?? createEventBus()
  const publisher = createPublisher({ bus, db, now })
  const hooks = withPublishing(events, publisher)

  const here = presence({ db, now })
  const onboarding = onboardingHook({
    db,
    now,
    onReport: hooks.onOnboardingReport,
    onFailed: hooks.onOnboardingFailed,
    onResolved: hooks.onCommandResolved,
  })

  const listener = await startOcppServer({
    ...options.ocpp,
    log,
    authorize: chargerAuthorizer({ db }),
    handlers: registryHandlers({
      db,
      now,
      onBoot: hooks.onBoot,
      onSkew: hooks.onSkew,
      onMismatch: hooks.onConnectorMismatch,
      onStatus: hooks.onStatus,
    }),
    // §4: every inbound frame counts as a sign of life, not only heartbeats.
    //
    // The frame publisher is built per connection, not once for the server:
    // its rate-limit windows are then freed when the socket closes, where a
    // shared map keyed by identity would hold a row for every charger ever
    // seen and never release one.
    logFor: (connection: Connection, wire: WireLogger) =>
      touchOnEveryFrame({
        db,
        now,
        chargerId: connection.chargerId,
        log: publishFrames({ bus, now, framesPerSecond }, wire),
      }),
    onConnect: (connection, ask) => {
      // Attached on the socket rather than on the boot. A charge point sends a
      // BootNotification when it starts up, not every time it reconnects, so a
      // station that comes back after a blip or a CSMS restart may never send
      // another one — and was, until now, reported Online while every command
      // to it answered "is not connected".
      onboarding.attach(connection, ask)
      here.onConnect(connection)
      publisher.chargerConnected(connection.chargerId, connection.identity)
    },
    onDisconnect: connection => {
      onboarding.detach(connection)
      here.onDisconnect(connection)
      publisher.chargerDisconnected(connection.chargerId, connection.identity, 'socket')
    },
    onBooted: (connection, ask) => {
      // Still attached here as well, and deliberately: a charger may send a
      // second BootNotification on a socket it already had a runner on, and
      // `attach` keeps the existing one rather than opening a second queue
      // beside calls still waiting in the first.
      onboarding.attach(connection, ask)
      onboarding.onBooted(connection)
    },
  })

  const watchdog = startWatchdog({
    db,
    now,
    sweepEveryMs,
    onWentOffline: hooks.onWentOffline,
  })

  return {
    listener,
    watchdog,
    bus,
    apiDeps: {
      db,
      now,
      events: bus,
      announceCharger: publisher.chargerUpdatedFrom,
      onboardNow: onboarding.onboardNow,
      commandRunnerFor: onboarding.runnerFor,
    },
    close: async () => {
      watchdog.stop()
      await listener.close()
    },
  }
}

export type { OnboardingReport }
