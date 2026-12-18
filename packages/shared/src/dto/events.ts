import type { ChargerRecord } from '../domain/records.js'
import type { ConnectorStatus } from '../domain/statuses.js'

/**
 * What the server pushes to an operator's browser.
 *
 * A discriminated union on `type`, so a screen can narrow an event to its
 * payload without a cast. Every event carries `at` as an ISO string rather
 * than a Date: it crosses the wire as JSON, and a Date would arrive as a
 * string pretending to be one.
 *
 * Three events PLAN.md §7 lists are absent — `transaction.started`,
 * `transaction.updated` and `transaction.completed`. There are no
 * transactions until Phase 3, and a type for data that cannot exist is a
 * promise the server cannot keep.
 */

/** A charger opened a session. */
export interface ChargerConnectedEvent {
  readonly type: 'charger.connected'
  readonly at: string
  readonly chargerId: number
  readonly identity: string
}

/** A charger's socket closed, or the watchdog presumed it gone. */
export interface ChargerDisconnectedEvent {
  readonly type: 'charger.disconnected'
  readonly at: string
  readonly chargerId: number
  readonly identity: string
  /** `socket` when it hung up, `silence` when the watchdog decided. */
  readonly because: 'socket' | 'silence'
}

/**
 * Any change to a charger's row: booted, approved, refused, onboarded.
 *
 * It carries the whole record rather than a patch so that a screen can replace
 * what it holds instead of merging — a merge needs every field's absence to
 * mean "unchanged", which a cleared field cannot say.
 */
export interface ChargerUpdatedEvent {
  readonly type: 'charger.updated'
  readonly at: string
  readonly charger: ChargerRecord
}

export interface ConnectorStatusChangedEvent {
  readonly type: 'connector.status_changed'
  readonly at: string
  readonly chargerId: number
  readonly identity: string
  readonly connectorNumber: number
  readonly status: ConnectorStatus
  readonly errorCode: string
}

/** One of our own calls to a charger finished, however it finished. */
export interface CommandResolvedEvent {
  readonly type: 'command.resolved'
  readonly at: string
  readonly commandId: number
  readonly chargerId: number
  readonly action: string
  readonly status: 'Accepted' | 'Rejected' | 'TimedOut' | 'Error'
  readonly durationMs: number
}

/** One frame in either direction. By far the most frequent event. */
export interface OcppMessageEvent {
  readonly type: 'ocpp.message'
  readonly at: string
  readonly identity: string
  readonly direction: 'in' | 'out'
  readonly raw: string
  readonly messageId?: string
  readonly action?: string
  readonly outcome?: string
  readonly durationMs?: number
  readonly reason?: string
}

/**
 * Events were dropped for this browser because it could not keep up.
 *
 * A control event, not something that happened to a charger. It exists so that
 * a screen showing a live log can say it has a gap rather than quietly showing
 * a log that is missing lines — which is worse than no log at all.
 */
export interface StreamLaggedEvent {
  readonly type: 'stream.lagged'
  readonly at: string
  readonly dropped: number
}

export type CsmsEvent =
  | ChargerConnectedEvent
  | ChargerDisconnectedEvent
  | ChargerUpdatedEvent
  | CommandResolvedEvent
  | ConnectorStatusChangedEvent
  | OcppMessageEvent
  | StreamLaggedEvent

export type CsmsEventType = CsmsEvent['type']
