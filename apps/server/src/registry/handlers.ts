import { heartbeatHandler } from '../ocpp/handler-heartbeat.js'
import type { HandlerTable } from '../ocpp/handlers.js'
import { meterValuesHandler } from '../ocpp/handler-meter-values.js'
import { type BootOptions, registryBootHandler } from './boot.js'
import { type StatusOptions, registryStatusHandler } from './status.js'

export interface RegistryHandlerOptions extends BootOptions, StatusOptions {}

/**
 * The three Phase 0 handlers, now backed by the registry.
 *
 * Heartbeat is unchanged and still the pure one from 0.5: its whole answer is
 * the current time, and the only state it needs — last_seen_at — is already
 * written for every inbound frame, not just this one. Wrapping it would mean
 * writing the same row twice per heartbeat for no gain.
 */
export const registryHandlers = (options: RegistryHandlerOptions): HandlerTable =>
  new Map([
    ['BootNotification', registryBootHandler(options)],
    ['Heartbeat', heartbeatHandler({ now: options.now })],
    ['StatusNotification', registryStatusHandler(options)],
    ['MeterValues', meterValuesHandler()],
  ])
