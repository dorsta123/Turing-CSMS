import type { CsmsEvent } from '@turing/shared'

import type { EventSourceLike } from '../../src/events/stream.js'

/**
 * An EventSource a test drives by hand.
 *
 * jsdom does implement EventSource, but a real one makes a real request, and
 * what these tests are about is what happens to an event after it arrives.
 */
export const fakeEventSource = () => {
  let closedCount = 0
  const source: EventSourceLike = {
    onopen: null,
    onmessage: null,
    onerror: null,
    close: () => {
      closedCount += 1
    },
  }

  return {
    source,
    open: () => source,
    /** Pretend the connection came up. */
    connect: () => source.onopen?.call(source, {}),
    /** Pretend it dropped; the browser would now be retrying. */
    fail: () => source.onerror?.call(source, {}),
    emit: (event: CsmsEvent) => source.onmessage?.call(source, { data: JSON.stringify(event) }),
    /** Deliver something that is not an event at all. */
    emitRaw: (data: string) => source.onmessage?.call(source, { data }),
    closedCount: () => closedCount,
  }
}

export type FakeEventSource = ReturnType<typeof fakeEventSource>
