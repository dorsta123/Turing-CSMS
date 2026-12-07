import cors from '@fastify/cors'
import Fastify from 'fastify'

/**
 * Operator API. Chargers will get their own listener on a separate port, so an
 * untrusted field device can never reach this one.
 */
const API_PORT = Number(process.env.API_PORT ?? 3001)

const app = Fastify({
  logger: {
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
    },
  },
})

await app.register(cors, { origin: true })

app.get('/api/health', () => ({ ok: true }))

await app.listen({ port: API_PORT, host: '0.0.0.0' })
