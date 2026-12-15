import type { CsmsEvent } from '@turing/shared'

export type EventListener = (event: CsmsEvent) => void

export interface EventBus {
  /** Hand an event to every current subscriber. Never throws. */
  readonly publish: (event: CsmsEvent) => void
  /** Listen. Returns the function that stops listening. */
  readonly subscribe: (listener: EventListener) => () => void
  /** How many subscribers there are, for a health check or a test. */
  readonly subscriberCount: () => number
}

export interface BusOptions {
  /** Called when a subscriber throws, which is always that subscriber's bug. */
  readonly onListenerError?: (cause: unknown) => void
}

/**
 * A fan-out with no queue and no history.
 *
 * Deliberately not an EventEmitter: this takes one event shape, and a typo in
 * an emitter's event name is a silent no-op that a type cannot catch.
 *
 * Nothing is buffered. An event published while nobody is listening is gone,
 * which is the whole contract — the live stream is live, and a browser that
 * connects late sees what happens next rather than what it missed. Buffering
 * would mean deciding how much to keep and for whom, and the decision was that
 * the log is live-only.
 *
 * A subscriber that throws does not stop the others, and does not stop the
 * publisher. The publisher is a charger's frame handler or a database write,
 * and neither may fail because a browser's stream broke.
 */
export const createEventBus = (options: BusOptions = {}): EventBus => {
  const listeners = new Set<EventListener>()

  return {
    publish: (event: CsmsEvent): void => {
      // A copy, so that a listener unsubscribing mid-publish neither skips
      // another listener nor revisits itself.
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch (cause) {
          options.onListenerError?.(cause)
        }
      }
    },

    subscribe: (listener: EventListener): (() => void) => {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },

    subscriberCount: () => listeners.size,
  }
}
