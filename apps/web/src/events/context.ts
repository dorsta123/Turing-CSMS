import type { CsmsEvent } from '@turing/shared'
import { createContext, useContext, useEffect, useRef } from 'react'

import type { StreamStatus } from './stream.js'

export type EventHandler = (event: CsmsEvent) => void

export interface EventStreamValue {
  readonly status: StreamStatus
  /** Listen to every event, until the returned function is called. */
  readonly subscribe: (handler: EventHandler) => () => void
}

/**
 * One stream for the whole app, handed down rather than opened per screen.
 *
 * A browser allows only a handful of connections per origin, and the server
 * drops events per stream when a client falls behind — so two streams would
 * mean two independent sets of gaps, and three screens would mean three.
 */
export const EventStreamContext = createContext<EventStreamValue | undefined>(undefined)

const useStream = (): EventStreamValue => {
  const value = useContext(EventStreamContext)
  // Not a silent no-op: a screen that quietly received no events would look
  // exactly like a fleet where nothing is happening.
  if (value == null) throw new Error('an EventStreamProvider must be above this component')
  return value
}

/** Whether the live stream is connected, for something that says so on screen. */
export const useStreamStatus = (): StreamStatus => useStream().status

/**
 * Run a handler on every event, for as long as the component is mounted.
 *
 * The handler may be a fresh closure on every render — the usual case, since it
 * will close over state. It is held in a ref and read when an event arrives, so
 * a new closure does not mean unsubscribing and resubscribing, which on a
 * stream shared by several screens would be a lot of churn for nothing.
 */
export const useCsmsEvents = (handler: EventHandler): void => {
  const { subscribe } = useStream()
  const latest = useRef(handler)

  useEffect(() => {
    latest.current = handler
  })

  useEffect(() => subscribe(event => latest.current(event)), [subscribe])
}
