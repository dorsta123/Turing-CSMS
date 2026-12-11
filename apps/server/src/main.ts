import cors from '@fastify/cors'
import Fastify from 'fastify'

import { DEFAULT_PORT } from './ocpp/listener.js'
import { startOcppServer } from './ocpp/start.js'
import { stdoutWireLogger } from './ocpp/stdout-log.js'

/**
 * Two listeners on two ports, deliberately.
 *
 * Chargers are field devices on networks we do not control, so they never
 * reach the operator API. Nothing is shared between the ports but the process.
 */
const API_PORT = Number(process.env.API_PORT ?? 3001)
const OCPP_PORT = Number(process.env.OCPP_PORT ?? DEFAULT_PORT)
const OCPP_BASE_PATH = process.env.OCPP_BASE_PATH ?? undefined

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

const ocpp = await startOcppServer({
  port: OCPP_PORT,
  basePath: OCPP_BASE_PATH,
  log: stdoutWireLogger,
  onStatus: report => {
    app.log.info(
      `${report.identity} connector ${report.connectorId} -> ${report.status} (${report.errorCode})`
    )
  },
})

app.log.info(`OCPP 1.6 listening on ws://localhost:${ocpp.port}${OCPP_BASE_PATH ?? '/ocpp16'}`)

await app.listen({ port: API_PORT, host: '0.0.0.0' })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void (async () => {
      await ocpp.close()
      await app.close()
      process.exit(0)
    })()
  })
}
