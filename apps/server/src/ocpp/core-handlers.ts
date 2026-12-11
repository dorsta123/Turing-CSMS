import { type BootOptions, bootNotificationHandler } from './handler-boot-notification.js'
import { heartbeatHandler } from './handler-heartbeat.js'
import { type StatusOptions, statusNotificationHandler } from './handler-status-notification.js'
import type { HandlerTable } from './handlers.js'

export interface CoreHandlerOptions extends BootOptions, StatusOptions {}

/**
 * The three actions Phase 0 answers for real.
 *
 * Every other action a charge point might send still gets `NotSupported`,
 * which is the honest answer: we recognise it and we do not do it yet. That is
 * deliberate rather than a gap — the plumbing proves it answers everything
 * before any of it does something useful.
 */
export const coreHandlers = (options: CoreHandlerOptions = {}): HandlerTable =>
  new Map([
    ['BootNotification', bootNotificationHandler(options)],
    ['Heartbeat', heartbeatHandler(options)],
    ['StatusNotification', statusNotificationHandler(options)],
  ])
