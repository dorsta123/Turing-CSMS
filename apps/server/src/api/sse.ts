import type { CsmsEvent } from '@turing/shared'

/**
 * Where an SSE stream writes.
 *
 * Structurally what a Node ServerResponse already is, declared as the three
 * members this needs so a test can supply a sink whose buffer it controls.
 * `writableLength` is the real backpressure signal: bytes Node has accepted
 * from us and not yet handed to the socket.
 */
export interface SseSink {
  readonly write: (chunk: string) => boolean
  readonly writableLength: number
  readonly end: () => void
}

/**
 * Past this many unflushed bytes, the client is not keeping up.
 *
 * 64 KiB is roughly a second of frames from a busy fleet, so a client under
 * this is merely momentarily behind rather than failing.
 */
export const HIGH_WATER_BYTES = 65_536

/** A comment line every so often, so an idle stream is known to be alive. */
export const KEEP_ALIVE_MS = 15_000

export interface SseStreamOptions {
  readonly sink: SseSink
  readonly now?: () => Date
  readonly highWaterBytes?: number
  readonly keepAliveMs?: number
}

export interface SseStream {
  readonly send: (event: CsmsEvent) => void
  readonly close: () => void
  /** Events discarded because the client was behind. For tests and health. */
  readonly droppedCount: () => number
}

/**
 * Serialise events to one browser, dropping rather than queueing.
 *
 * The rule this exists to enforce: a browser that stops reading must cost us
 * nothing but the events it misses. Node buffers whatever we write, so writing
 * to a stalled socket grows the heap until the process dies — one tab left
 * open on a sleeping laptop would be enough. So when the unflushed buffer is
 * past the high-water mark, events are counted and thrown away.
 *
 * The client is told. On the first event after a gap it receives a
 * `stream.lagged` saying how many it missed, because a live log silently
 * missing lines is worse than one that admits a gap.
 *
 * No `id:` field is sent. SSE clients resume with Last-Event-ID, and nothing
 * here can honour that: there is no history to replay from. Sending ids would
 * invite a client to ask for something that does not exist.
 */
export const openSseStream = (options: SseStreamOptions): SseStream => {
  const {
    sink,
    now = () => new Date(),
    highWaterBytes = HIGH_WATER_BYTES,
    keepAliveMs = KEEP_ALIVE_MS,
  } = options

  let dropped = 0
  let closed = false

  const write = (payload: CsmsEvent): void => {
    sink.write(`data: ${JSON.stringify(payload)}\n\n`)
  }

  const keepAlive = setInterval(() => {
    if (closed) return
    // A comment: every SSE client ignores it, and proxies that would close an
    // idle connection see traffic.
    sink.write(': keep-alive\n\n')
  }, keepAliveMs)
  keepAlive.unref?.()

  return {
    send: (event: CsmsEvent): void => {
      if (closed) return
      if (sink.writableLength > highWaterBytes) {
        dropped += 1
        return
      }
      if (dropped > 0) {
        const missed = dropped
        // Cleared first: if the notice itself cannot be written, the count
        // starting again from the next drop is better than reporting the same
        // gap twice.
        dropped = 0
        write({ type: 'stream.lagged', at: now().toISOString(), dropped: missed })
      }
      write(event)
    },

    close: (): void => {
      if (closed) return
      closed = true
      clearInterval(keepAlive)
      sink.end()
    },

    droppedCount: () => dropped,
  }
}
