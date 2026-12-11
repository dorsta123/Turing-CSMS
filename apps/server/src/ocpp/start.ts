import { type CoreHandlerOptions, coreHandlers } from './core-handlers.js'
import { type Listener, type ListenerOptions, startListener } from './listener.js'
import { createCaller } from './outbound.js'
import { PendingCalls } from './pending-calls.js'
import { attachSession } from './session.js'
import { noLogging, type WireLogger } from './wire-log.js'

export interface OcppServerOptions extends CoreHandlerOptions {
  readonly port?: number
  readonly host?: string
  readonly basePath?: string
  readonly log?: WireLogger
  readonly callTimeoutMs?: number
  /** Ask each charger for its configuration once it has booted. Default true. */
  readonly probeOnBoot?: boolean
}

/** Keys worth reading first. An empty request would return every key a charger has. */
const PROBE_KEYS = ['HeartbeatInterval', 'NumberOfConnectors', 'MeterValueSampleInterval']

/**
 * Start the OCPP endpoint with the Phase 0 behaviour wired together.
 *
 * Each charge point gets its own PendingCalls, so one charger's timeouts and
 * disconnections cannot disturb another's.
 */
export const startOcppServer = async (options: OcppServerOptions = {}): Promise<Listener> => {
  const { port, host, basePath, log = noLogging, callTimeoutMs, probeOnBoot = true } = options
  const handlers = coreHandlers(options)

  const listenerOptions: ListenerOptions = {
    port,
    host,
    basePath,
    onConnect: connection => {
      const pending = new PendingCalls(callTimeoutMs)
      const ask = createCaller(connection, pending, log)

      attachSession(connection, {
        handlers,
        log,
        pending,
        onAnswered: (action, outcome) => {
          if (!probeOnBoot || action !== 'BootNotification' || outcome !== 'answered') {
            return
          }
          // Fired after the BootNotification reply has gone out, never from
          // inside the handler: the charger is only ready to be asked things
          // once it has had its answer.
          //
          // This is the one outbound call Phase 0 makes, and it is a real step
          // from Phase 1's onboarding sequence rather than throwaway code.
          void ask('GetConfiguration', { key: PROBE_KEYS }).catch((cause: unknown) => {
            log({
              at: new Date(),
              identity: connection.identity,
              direction: 'out',
              raw: '',
              action: 'GetConfiguration',
              outcome: 'dropped',
              reason: cause instanceof Error ? cause.message : String(cause),
            })
          })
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
