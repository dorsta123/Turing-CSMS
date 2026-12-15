import { useQueryClient } from '@tanstack/react-query'
import { type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { applyEvent } from './apply.js'
import { EventStreamContext, type EventHandler, type EventStreamValue } from './context.js'
import { type EventSourceLike, type StreamStatus, openEventStream } from './stream.js'

export interface EventStreamProviderProps {
  readonly children: ReactNode
  readonly url?: string
  /** Overridable so a test can drive a stream it holds. */
  readonly open?: (url: string) => EventSourceLike
}

/**
 * Hold the live stream open and fold what arrives into the query cache.
 *
 * The cache is written here, once, rather than by each screen: a charger's row
 * has to change whether or not the fleet screen is open, otherwise going back
 * to it would show what was true when it was last mounted.
 *
 * Screens that want the raw feed — a live log — subscribe on top via
 * `useCsmsEvents`. They are called after the cache has been updated, so a
 * handler that reads a query sees the same event the cache already has.
 */
export const EventStreamProvider = (props: EventStreamProviderProps) => {
  const { children, url, open } = props
  const client = useQueryClient()
  const [status, setStatus] = useState<StreamStatus>('connecting')
  const handlers = useRef(new Set<EventHandler>())

  const subscribe = useCallback((handler: EventHandler) => {
    handlers.current.add(handler)
    return () => {
      handlers.current.delete(handler)
    }
  }, [])

  useEffect(
    () =>
      openEventStream({
        url,
        open,
        onStatus: setStatus,
        onEvent: event => {
          applyEvent(client, event)
          // A copy: a handler that unsubscribes when it sees its event — a log
          // that stops at the first frame, say — would otherwise mutate the set
          // we are walking.
          for (const handler of [...handlers.current]) handler(event)
        },
      }),
    [client, open, url]
  )

  const value = useMemo<EventStreamValue>(() => ({ status, subscribe }), [status, subscribe])

  return <EventStreamContext.Provider value={value}>{children}</EventStreamContext.Provider>
}
