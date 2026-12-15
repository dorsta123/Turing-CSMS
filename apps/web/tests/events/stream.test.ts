import { describe, expect, it, vi } from 'vitest'

import { EVENTS_URL, openEventStream } from '../../src/events/stream.js'
import { fakeEventSource } from '../helpers/stream.js'

const anEvent = { type: 'charger.connected', at: 'now', chargerId: 1, identity: 'CS-1' } as const

describe('opening the stream', () => {
  it('opens the events endpoint', () => {
    const open = vi.fn(fakeEventSource().open)
    openEventStream({ onEvent: vi.fn(), open })
    // Spelled out rather than compared against the constant: a test written in
    // terms of EVENTS_URL agrees with whatever EVENTS_URL happens to say.
    expect(open).toHaveBeenCalledWith('/api/events')
    expect(EVENTS_URL).toBe('/api/events')
  })

  it('opens somewhere else when told to', () => {
    const open = vi.fn(fakeEventSource().open)
    openEventStream({ onEvent: vi.fn(), open, url: '/elsewhere' })
    expect(open).toHaveBeenCalledWith('/elsewhere')
  })

  it('says it is connecting before anything has happened', () => {
    const onStatus = vi.fn()
    openEventStream({ onEvent: vi.fn(), onStatus, open: fakeEventSource().open })
    expect(onStatus).toHaveBeenCalledWith('connecting')
  })

  it('says it is live once the connection is up', () => {
    const stream = fakeEventSource()
    const onStatus = vi.fn()
    openEventStream({ onEvent: vi.fn(), onStatus, open: stream.open })
    stream.connect()
    expect(onStatus).toHaveBeenLastCalledWith('open')
  })

  it('says it is retrying when the connection drops', () => {
    const stream = fakeEventSource()
    const onStatus = vi.fn()
    openEventStream({ onEvent: vi.fn(), onStatus, open: stream.open })
    stream.connect()
    stream.fail()
    expect(onStatus).toHaveBeenLastCalledWith('retrying')
  })

  it('leaves the reconnecting to the browser', () => {
    const stream = fakeEventSource()
    const open = vi.fn(stream.open)
    openEventStream({ onEvent: vi.fn(), open })
    stream.connect()
    stream.fail()
    // EventSource retries a dropped connection itself. Opening a second one
    // here would leave two racing to be the one that works.
    expect(open).toHaveBeenCalledTimes(1)
    expect(stream.closedCount()).toBe(0)
  })
})

describe('what arrives', () => {
  it('hands over a parsed event', () => {
    const stream = fakeEventSource()
    const onEvent = vi.fn()
    openEventStream({ onEvent, open: stream.open })
    stream.emit(anEvent)
    expect(onEvent).toHaveBeenCalledWith(anEvent)
  })

  it('hands over every event, in order', () => {
    const stream = fakeEventSource()
    const seen: string[] = []
    openEventStream({ onEvent: event => seen.push(event.type), open: stream.open })
    stream.emit(anEvent)
    stream.emit({ type: 'stream.lagged', at: 'now', dropped: 3 })
    expect(seen).toEqual(['charger.connected', 'stream.lagged'])
  })

  it('reports a frame that is not JSON instead of throwing', () => {
    const stream = fakeEventSource()
    const onEvent = vi.fn()
    const onUnreadable = vi.fn()
    openEventStream({ onEvent, onUnreadable, open: stream.open })
    expect(() => stream.emitRaw('{ not json')).not.toThrow()
    expect(onUnreadable).toHaveBeenCalledWith('{ not json')
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('reports JSON that is not an event', () => {
    const stream = fakeEventSource()
    const onEvent = vi.fn()
    const onUnreadable = vi.fn()
    openEventStream({ onEvent, onUnreadable, open: stream.open })
    stream.emitRaw('{"at":"now"}')
    stream.emitRaw('"a string"')
    stream.emitRaw('null')
    expect(onUnreadable).toHaveBeenCalledTimes(3)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('survives a bad frame and keeps delivering the next one', () => {
    const stream = fakeEventSource()
    const onEvent = vi.fn()
    openEventStream({ onEvent, open: stream.open })
    stream.emitRaw('nonsense')
    stream.emit(anEvent)
    expect(onEvent).toHaveBeenCalledWith(anEvent)
  })
})

describe('closing the stream', () => {
  it('closes the connection', () => {
    const stream = fakeEventSource()
    openEventStream({ onEvent: vi.fn(), open: stream.open })()
    expect(stream.closedCount()).toBe(1)
  })

  it('stops delivering events', () => {
    const stream = fakeEventSource()
    const onEvent = vi.fn()
    openEventStream({ onEvent, open: stream.open })()
    stream.emit(anEvent)
    expect(onEvent).not.toHaveBeenCalled()
  })

  it('does not then tell anyone it is retrying', () => {
    const stream = fakeEventSource()
    const onStatus = vi.fn()
    openEventStream({ onEvent: vi.fn(), onStatus, open: stream.open })()
    stream.fail()
    stream.connect()
    expect(onStatus.mock.calls.map(call => call[0])).toEqual(['connecting'])
  })
})
