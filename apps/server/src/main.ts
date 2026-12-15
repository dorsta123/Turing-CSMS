import cors from '@fastify/cors'
import Fastify from 'fastify'

import { registerApi } from './api/index.js'
import { startCsms } from './app/csms.js'
import { applyMigrations } from './db/migrate-runner.js'
import { openDatabase } from './db/open.js'
import { DEFAULT_PORT } from './ocpp/listener.js'
import { DEFAULT_BASE_PATH } from './ocpp/connection-path.js'
import { stdoutWireLogger } from './ocpp/stdout-log.js'

/**
 * Two listeners on two ports, deliberately.
 *
 * Chargers are field devices on networks we do not control, so they never
 * reach the operator API. Nothing is shared between the ports but the process.
 */
const API_PORT = Number(process.env.API_PORT ?? 3001)
const OCPP_PORT = Number(process.env.OCPP_PORT ?? DEFAULT_PORT)
const OCPP_BASE_PATH = process.env.OCPP_BASE_PATH ?? DEFAULT_BASE_PATH
const OCPP_PUBLIC_HOST = process.env.OCPP_PUBLIC_HOST ?? `localhost:${OCPP_PORT}`
const DATABASE_FILE = process.env.DATABASE_FILE ?? 'turing-csms.db'

const opened = openDatabase(DATABASE_FILE)
// Migrating on boot rather than in a deploy step: this is a single-file
// database that ships with the process, and a schema older than the code is a
// crash waiting for the first query rather than a situation to tolerate.
applyMigrations(opened.db)

const app = Fastify({
  // An SSE stream is a response that never ends, and close() waits for open
  // connections: without this, one browser with the fleet page open would make
  // the process hang on SIGINT until that tab was closed.
  forceCloseConnections: true,
  logger: {
    transport: {
      target: 'pino-pretty',
      options: { translateTime: 'HH:MM:ss', ignore: 'pid,hostname' },
    },
  },
})

await app.register(cors, { origin: true })

app.get('/api/health', () => ({ ok: true }))

const csms = await startCsms({
  db: opened.db,
  log: stdoutWireLogger,
  ocpp: { port: OCPP_PORT, basePath: OCPP_BASE_PATH },
  events: {
    onBoot: event => {
      app.log.info(`${event.identity} booted -> ${event.status}`)
    },
    onSkew: skew => {
      app.log.warn(`${skew.identity} clock is off by ${Math.round(skew.skewMs / 1000)}s`)
    },
    onConnectorMismatch: mismatch => {
      app.log.warn(
        `${mismatch.identity} reports connector ${mismatch.reported}, we expected ${mismatch.expected}`
      )
    },
    onOnboardingReport: report => {
      app.log.info(
        `onboarding ${report.runId} -> ${report.outcome} ` +
          `(wrote ${report.written.length}, refused ${report.refused.length})`
      )
    },
    onOnboardingFailed: (identity, cause) => {
      app.log.error(`onboarding ${identity} threw: ${String(cause)}`)
    },
    onWentOffline: charger => {
      app.log.warn(`${charger.identity} has gone quiet`)
    },
  },
})

await registerApi(app, {
  ...csms.apiDeps,
  websocketUrlFor: identity => `ws://${OCPP_PUBLIC_HOST}${OCPP_BASE_PATH}/${identity}`,
})

app.log.info(`OCPP 1.6 listening on ws://localhost:${csms.listener.port}${OCPP_BASE_PATH}`)

await app.listen({ port: API_PORT, host: '0.0.0.0' })

for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void (async () => {
      await csms.close()
      await app.close()
      opened.close()
      process.exit(0)
    })()
  })
}
