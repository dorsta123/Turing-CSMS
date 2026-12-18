import type { CsmsEvent } from '@turing/shared'
import { describe, expect, it } from 'vitest'

import { createEventBus } from '../../../apps/server/src/events/bus.js'

const anEvent = (identity = 'CS-1'): CsmsEvent => ({
  type: 'charger.connected',
  at: '2026-12-15T00:00:00.000Z',
  chargerId: 1,
  identity,
})

describe('handing events out', () => {
  it('gives an event to a subscriber', () => {
    const bus = createEventBus()
    const seen: CsmsEvent[] = []
    bus.subscribe(event => seen.push(event))
    bus.publish(anEvent())
    expect(seen).toEqual([anEvent()])
  })

  it('gives it to every subscriber', () => {
    const bus = createEventBus()
    const first: CsmsEvent[] = []
    const second: CsmsEvent[] = []
    bus.subscribe(e => first.push(e))
    bus.subscribe(e => second.push(e))
    bus.publish(anEvent())
    expect(first).toHaveLength(1)
    expect(second).toHaveLength(1)
  })

  it('keeps them in the order they were published', () => {
    const bus = createEventBus()
    const seen: string[] = []
    bus.subscribe(e => seen.push(e.type === 'charger.connected' ? e.identity : e.type))
    bus.publish(anEvent('CS-1'))
    bus.publish(anEvent('CS-2'))
    expect(seen).toEqual(['CS-1', 'CS-2'])
  })

  it('throws nothing away when nobody is listening', () => {
    // Nothing is buffered, which is the whole contract: the live stream is
    // live, and a browser that connects late sees what happens next.
    const bus = createEventBus()
    expect(() => { bus.publish(anEvent()) }).not.toThrow()

    const seen: CsmsEvent[] = []
    bus.subscribe(e => seen.push(e))
    expect(seen).toEqual([])
  })

  it('counts its subscribers', () => {
    const bus = createEventBus()
    expect(bus.subscriberCount()).toBe(0)
    const stop = bus.subscribe(() => undefined)
    expect(bus.subscriberCount()).toBe(1)
    stop()
    expect(bus.subscriberCount()).toBe(0)
  })
})

describe('giving up listening', () => {
  it('stops sending to a subscriber that unsubscribed', () => {
    const bus = createEventBus()
    const seen: CsmsEvent[] = []
    const stop = bus.subscribe(e => seen.push(e))
    stop()
    bus.publish(anEvent())
    expect(seen).toEqual([])
  })

  it('leaves the others listening', () => {
    const bus = createEventBus()
    const kept: CsmsEvent[] = []
    const stop = bus.subscribe(() => undefined)
    bus.subscribe(e => kept.push(e))
    stop()
    bus.publish(anEvent())
    expect(kept).toHaveLength(1)
  })

  it('can be called twice', () => {
    const bus = createEventBus()
    const stop = bus.subscribe(() => undefined)
    stop()
    expect(() => { stop() }).not.toThrow()
    expect(bus.subscriberCount()).toBe(0)
  })

  it('lets a subscriber unsubscribe from inside its own handler', () => {
    // A stream whose socket closed does exactly this.
    const bus = createEventBus()
    const seen: CsmsEvent[] = []
    const stop = bus.subscribe(event => {
      seen.push(event)
      stop()
    })
    bus.publish(anEvent())
    bus.publish(anEvent())
    expect(seen).toHaveLength(1)
  })

  it('still reaches the subscribers after one that unsubscribed mid-publish', () => {
    // Iterating the live set would skip the next listener here.
    const bus = createEventBus()
    const later: CsmsEvent[] = []
    const stop = bus.subscribe(() => {
      stop()
    })
    bus.subscribe(e => later.push(e))
    bus.publish(anEvent())
    expect(later).toHaveLength(1)
  })

  it('does not deliver to a subscriber added during a publish', () => {
    // It was not listening when the event happened.
    const bus = createEventBus()
    const late: CsmsEvent[] = []
    bus.subscribe(() => {
      bus.subscribe(e => late.push(e))
    })
    bus.publish(anEvent())
    expect(late).toEqual([])
  })
})

describe('a subscriber that throws', () => {
  it('does not stop the publisher', () => {
    // The publisher is a charger's frame handler or a database write, and
    // neither may fail because a browser's stream broke.
    const bus = createEventBus()
    bus.subscribe(() => {
      throw new Error('the socket went away')
    })
    expect(() => { bus.publish(anEvent()) }).not.toThrow()
  })

  it('does not stop the other subscribers', () => {
    const bus = createEventBus()
    const seen: CsmsEvent[] = []
    bus.subscribe(() => {
      throw new Error('boom')
    })
    bus.subscribe(e => seen.push(e))
    bus.publish(anEvent())
    expect(seen).toHaveLength(1)
  })

  it('is reported, because it is that subscriber\'s bug', () => {
    const failures: unknown[] = []
    const bus = createEventBus({ onListenerError: cause => failures.push(cause) })
    bus.subscribe(() => {
      throw new Error('boom')
    })
    bus.publish(anEvent())
    expect(failures).toHaveLength(1)
    expect((failures[0] as Error).message).toBe('boom')
  })

  it('stays subscribed, because one failure is not a pattern', () => {
    let calls = 0
    const bus = createEventBus({ onListenerError: () => undefined })
    bus.subscribe(() => {
      calls += 1
      throw new Error('boom')
    })
    bus.publish(anEvent())
    bus.publish(anEvent())
    expect(calls).toBe(2)
  })

  it('is survivable with no error handler at all', () => {
    const bus = createEventBus()
    bus.subscribe(() => {
      throw new Error('boom')
    })
    expect(() => { bus.publish(anEvent()) }).not.toThrow()
  })
})
