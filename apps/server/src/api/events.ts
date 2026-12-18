import type { FastifyInstance } from 'fastify'

import type { ApiDeps } from './deps.js'
import { openSseStream } from './sse.js'

/** Server-sent events, not a WebSocket: operators only ever read. */
const SSE_HEADERS = {
  'Cache-Control': 'no-cache, no-transform',
  'Content-Type': 'text/event-stream; charset=utf-8',
  // Nginx buffers proxied responses by default, which would hold every event
  // until the buffer filled — turning a live stream into a batch one.
  'X-Accel-Buffering': 'no',
} as const

/**
 * One stream per browser, for as long as it stays open.
 *
 * Fastify is told not to serialise the reply: `reply.hijack()` hands us the
 * raw socket, because the whole point is a response that never ends.
 */
export const eventRoutes = (deps: ApiDeps) => async (app: FastifyInstance): Promise<void> => {
  app.get('/api/events', (request, reply) => {
    reply.hijack()
    reply.raw.writeHead(200, SSE_HEADERS)
    // An immediate comment, so a client knows it is connected before anything
    // has happened on any charger.
    reply.raw.write(': connected\n\n')

    const stream = openSseStream({ sink: reply.raw, now: deps.now })
    const unsubscribe = deps.events?.subscribe(event => {
      stream.send(event)
    })

    const stop = (): void => {
      unsubscribe?.()
      stream.close()
    }

    // 'close' fires whether the browser navigated away, lost its network, or
    // the process is shutting down. Without this the subscription outlives the
    // socket and the bus grows a listener per page load.
    request.raw.on('close', stop)
    request.raw.on('error', stop)
  })
}
