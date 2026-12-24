import type { Authorizer } from '../auth/authorizer.js'
import type { Connection } from './connections.js'
import { type CoreHandlerOptions, coreHandlers } from './core-handlers.js'
import type { HandlerTable } from './handlers.js'
import { type Listener, type ListenerOptions, startListener } from './listener.js'
import { type Caller, createCaller } from './outbound.js'
import { PendingCalls } from './pending-calls.js'
import { attachSession } from './session.js'
import { noLogging, type WireLogger } from './wire-log.js'

export interface OcppServerOptions extends CoreHandlerOptions {
  readonly port?: number
  readonly host?: string
  readonly basePath?: string
  readonly log?: WireLogger
  readonly callTimeoutMs?: number
  /** Who may open a session. Default: everyone, which is what a bare listener does. */
  readonly authorize?: Authorizer
  /** What the server answers. Default: the three core actions. */
  readonly handlers?: HandlerTable
  /**
   * Wrap the log for one charger, which is how a per-connection concern such
   * as touching last_seen_at attaches without the session knowing about it.
   */
  readonly logFor?: (connection: Connection, log: WireLogger) => WireLogger
  /**
   * Called as soon as a charger's socket is accepted, with a way to ask it
   * things.
   *
   * `ask` is handed over here rather than only on boot because §4.2 asks for a
   * BootNotification when a charge point *starts up*, not on every socket: one
   * that reconnects after a blip may simply resume talking, and withholding
   * `ask` until a boot that never comes leaves it connected and unreachable.
   */
  readonly onConnect?: (connection: Connection, ask: Caller) => void
  readonly onDisconnect?: (connection: Connection, code: number, reason: string) => void
  /**
   * Called once a BootNotification has been answered, with the same way to ask
   * this charger things that `onConnect` was given. A boot is what tells us
   * who the charger is and whether it is accepted, so anything that depends on
   * knowing that belongs here rather than on connect.
   */
  readonly onBooted?: (connection: Connection, ask: Caller) => void
}

/**
 * Start the OCPP endpoint.
 *
 * Each charge point gets its own PendingCalls, so one charger's timeouts and
 * disconnections cannot disturb another's. What the server *does* with what a
 * charger says is not decided here — handlers and the boot hook are passed in,
 * because this file is about one charger having a conversation at all.
 */
export const startOcppServer = async (options: OcppServerOptions = {}): Promise<Listener> => {
  const { port, host, basePath, log = noLogging, callTimeoutMs, authorize, onBooted } = options
  const handlers = options.handlers ?? coreHandlers(options)

  const listenerOptions: ListenerOptions = {
    port,
    host,
    basePath,
    authorize,
    onDisconnect: options.onDisconnect,
    onConnect: connection => {
      const connectionLog = options.logFor?.(connection, log) ?? log
      const pending = new PendingCalls(callTimeoutMs)
      const ask = createCaller(connection, pending, connectionLog)

      // Before the session is attached, so that the first frame a charger
      // sends already finds its charger marked online.
      options.onConnect?.(connection, ask)

      attachSession(connection, {
        handlers,
        log: connectionLog,
        pending,
        onAnswered: (action, outcome) => {
          if (action !== 'BootNotification' || outcome !== 'answered') {
            return
          }
          // Fired after the reply has gone out, never from inside the handler.
          onBooted?.(connection, ask)
        },
      })

      connection.socket.on('close', () => {
        // Anything still waiting will never be answered now.
        pending.cancelAll(`${connection.identity} disconnected`)
      })
    },
    onReject: (reason, url) => {
      log({
        at: new Date(),
        identity: url ?? 'unknown',
        direction: 'in',
        raw: '',
        outcome: 'dropped',
        reason,
      })
    },
  }

  return startListener(listenerOptions)
}
