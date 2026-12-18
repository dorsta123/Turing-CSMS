import type { CsmsEvent } from '@turing/shared'

import { API_BASE } from '../api/request.js'

export const EVENTS_URL = `${API_BASE}/events`

/**
 * What this needs of an EventSource.
 *
 * Narrower than the real thing so a test can hand over an object it drives by
 * hand. jsdom does implement EventSource, but driving a real one means a real
 * HTTP request, and the point of these tests is the folding, not the fetch.
 */
export interface EventSourceLike {
  onopen: ((this: unknown, event: unknown) => void) | null
  onmessage: ((this: unknown, event: { data: string }) => void) | null
  onerror: ((this: unknown, event: unknown) => void) | null
  readonly close: () => void
}

/** Connecting, connected, or dropped and being retried by the browser. */
export type StreamStatus = 'connecting' | 'open' | 'retrying'

export interface EventStreamOptions {
  readonly onEvent: (event: CsmsEvent) => void
  readonly onStatus?: (status: StreamStatus) => void
  /** A frame that was not JSON, or was not an event. Counted, not thrown. */
  readonly onUnreadable?: (data: string) => void
  readonly url?: string
  readonly open?: (url: string) => EventSourceLike
}

const parse = (data: string): CsmsEvent | undefined => {
  try {
    const parsed: unknown = JSON.parse(data)
    const looksLikeAnEvent =
      typeof parsed === 'object' && parsed != null && typeof (parsed as CsmsEvent).type === 'string'
    if (looksLikeAnEvent) return parsed as CsmsEvent
  } catch {
    // Left to the caller to report: a stream that threw here would take the
    // whole subscription down over one bad frame.
  }
  return undefined
}

/**
 * Subscribe to the server's event stream until the returned function is called.
 *
 * Reconnection is the browser's job, not ours: EventSource retries a dropped
 * connection on its own, with its own backoff, and a second layer of retrying
 * on top of that would produce two connections racing to be the one that works.
 * All we do on an error is say so, so the UI can admit it is behind.
 *
 * There is no catch-up. The server keeps no history to replay, so a stream that
 * comes back knows only what happens next — which is why every screen behind it
 * is backed by a query it can refetch rather than by the stream alone.
 */
export const openEventStream = (options: EventStreamOptions): (() => void) => {
  const {
    onEvent,
    onStatus,
    onUnreadable,
    url = EVENTS_URL,
    open = (at: string) => new EventSource(at) as EventSourceLike,
  } = options

  onStatus?.('connecting')
  const source = open(url)

  source.onopen = () => onStatus?.('open')
  source.onerror = () => onStatus?.('retrying')
  source.onmessage = message => {
    const event = parse(message.data)
    if (event == null) {
      onUnreadable?.(message.data)
      return
    }
    onEvent(event)
  }

  return () => {
    // Handlers cleared before closing: a close can itself fire onerror, and a
    // caller that has unsubscribed should not then be told it is retrying.
    source.onopen = null
    source.onmessage = null
    source.onerror = null
    source.close()
  }
}
