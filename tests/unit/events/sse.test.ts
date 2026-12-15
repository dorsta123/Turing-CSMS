import type { CsmsEvent } from '@turing/shared'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  HIGH_WATER_BYTES,
  KEEP_ALIVE_MS,
  type SseSink,
  openSseStream,
} from '../../../apps/server/src/api/sse.js'

/** A sink whose backlog the test decides. */
const fakeSink = () => {
  const written: string[] = []
  let backlog = 0
  let ended = false
  const sink: SseSink = {
    write: chunk => {
      written.push(chunk)
      return true
    },
    get writableLength () {
      return backlog
    },
    end: () => {
      ended = true
    },
  }
  return {
    sink,
    written,
    events: () =>
      written
        .filter(chunk => chunk.startsWith('data: '))
        .map(chunk => JSON.parse(chunk.slice(6).trimEnd()) as CsmsEvent),
    setBacklog: (bytes: number) => {
      backlog = bytes
    },
    isEnded: () => ended,
  }
}

const NOW = new Date('2026-12-15T00:00:00.000Z')

const anEvent = (identity = 'CS-1'): CsmsEvent => ({
  type: 'charger.connected',
  at: '2026-12-15T00:00:00.000Z',
  chargerId: 1,
  identity,
})

afterEach(() => {
  vi.useRealTimers()
})

describe('writing events out', () => {
  it('writes one SSE frame per event', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.send(anEvent())
    expect(sink.written).toEqual([`data: ${JSON.stringify(anEvent())}\n\n`])
    stream.close()
  })

  it('ends each frame with a blank line, which is what delimits them', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.send(anEvent())
    expect(sink.written[0]?.endsWith('\n\n')).toBe(true)
    stream.close()
  })

  it('writes the event whole, so a client can narrow on its type', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.send(anEvent())
    expect(sink.events()[0]).toEqual(anEvent())
    stream.close()
  })

  it('sends no id field, because there is no history to resume from', () => {
    // Sending ids would invite a client to ask, with Last-Event-ID, for
    // something nothing here can produce.
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.send(anEvent())
    expect(sink.written.join('')).not.toContain('id:')
    stream.close()
  })

  it('keeps writing after many events', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    for (let n = 0; n < 50; n += 1) stream.send(anEvent(`CS-${n}`))
    expect(sink.events()).toHaveLength(50)
    expect(stream.droppedCount()).toBe(0)
    stream.close()
  })
})

describe('a client that cannot keep up', () => {
  it('drops events rather than queueing them', () => {
    // Node buffers whatever we write, so writing to a stalled socket grows the
    // heap until the process dies — one tab on a sleeping laptop would do it.
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    stream.send(anEvent())
    expect(sink.events()).toEqual([])
    expect(stream.droppedCount()).toBe(1)
    stream.close()
  })

  it('counts every event it dropped', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    for (let n = 0; n < 5; n += 1) stream.send(anEvent())
    expect(stream.droppedCount()).toBe(5)
    stream.close()
  })

  it('writes to a client merely a little behind', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES)
    stream.send(anEvent())
    expect(sink.events()).toHaveLength(1)
    stream.close()
  })

  it('tells the client about the gap once it can be written to again', () => {
    // A live log silently missing lines is worse than one that admits a gap.
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    stream.send(anEvent())
    stream.send(anEvent())
    sink.setBacklog(0)
    stream.send(anEvent('CS-back'))

    expect(sink.events()).toEqual([
      { type: 'stream.lagged', at: NOW.toISOString(), dropped: 2 },
      anEvent('CS-back'),
    ])
    stream.close()
  })

  it('reports the gap before the event that follows it', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    stream.send(anEvent())
    sink.setBacklog(0)
    stream.send(anEvent())
    expect(sink.events()[0]?.type).toBe('stream.lagged')
    stream.close()
  })

  it('does not report the same gap twice', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    stream.send(anEvent())
    sink.setBacklog(0)
    stream.send(anEvent())
    stream.send(anEvent())
    expect(sink.events().filter(e => e.type === 'stream.lagged')).toHaveLength(1)
    stream.close()
  })

  it('reports a second gap separately', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    stream.send(anEvent())
    sink.setBacklog(0)
    stream.send(anEvent())
    sink.setBacklog(HIGH_WATER_BYTES + 1)
    stream.send(anEvent())
    stream.send(anEvent())
    sink.setBacklog(0)
    stream.send(anEvent())
    const gaps = sink.events().filter(e => e.type === 'stream.lagged')
    expect(gaps.map(e => (e as { dropped: number }).dropped)).toEqual([1, 2])
    stream.close()
  })

  it('takes its own high-water mark', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW, highWaterBytes: 10 })
    sink.setBacklog(11)
    stream.send(anEvent())
    expect(stream.droppedCount()).toBe(1)
    stream.close()
  })
})

describe('keeping an idle stream alive', () => {
  it('sends a comment every interval', () => {
    // Proxies close an idle connection; every SSE client ignores a comment.
    vi.useFakeTimers()
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    vi.advanceTimersByTime(KEEP_ALIVE_MS)
    expect(sink.written).toEqual([': keep-alive\n\n'])
    stream.close()
  })

  it('sends nothing before the interval is up', () => {
    vi.useFakeTimers()
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    vi.advanceTimersByTime(KEEP_ALIVE_MS - 1)
    expect(sink.written).toEqual([])
    stream.close()
  })

  it('keeps sending them', () => {
    vi.useFakeTimers()
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    vi.advanceTimersByTime(KEEP_ALIVE_MS * 3)
    expect(sink.written).toHaveLength(3)
    stream.close()
  })

  it('is not a data frame, so it cannot be parsed as an event', () => {
    vi.useFakeTimers()
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    vi.advanceTimersByTime(KEEP_ALIVE_MS)
    expect(sink.events()).toEqual([])
    stream.close()
  })

  it('stops once the stream is closed', () => {
    vi.useFakeTimers()
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.close()
    vi.advanceTimersByTime(KEEP_ALIVE_MS * 5)
    expect(sink.written).toEqual([])
  })

  it('leaves no timer behind', () => {
    // Writing nothing is not enough: an interval that still fires every
    // fifteen seconds for every stream ever opened is a leak that a silent
    // callback hides rather than fixes.
    vi.useFakeTimers()
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    expect(vi.getTimerCount()).toBe(1)
    stream.close()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('does not hold the process open by itself', () => {
    const sink = fakeSink()
    const spy = vi.spyOn(globalThis, 'setInterval')
    const stream = openSseStream({ sink: sink.sink, now: () => NOW, keepAliveMs: 60_000 })
    const handle = spy.mock.results[0]?.value as NodeJS.Timeout
    expect(handle.hasRef()).toBe(false)
    stream.close()
    spy.mockRestore()
  })
})

describe('closing', () => {
  it('ends the sink', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.close()
    expect(sink.isEnded()).toBe(true)
  })

  it('writes nothing more', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.close()
    stream.send(anEvent())
    expect(sink.written).toEqual([])
  })

  it('can be closed twice', () => {
    const sink = fakeSink()
    const stream = openSseStream({ sink: sink.sink, now: () => NOW })
    stream.close()
    expect(() => { stream.close() }).not.toThrow()
  })
})
