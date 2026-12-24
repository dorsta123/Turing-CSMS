/**
 * Shared between the server and the web app: the status vocabularies, the
 * record shapes the API returns, and the request schemas it validates.
 *
 * Consumed as a build (`dist`), not as source: the server emits plain ESM and
 * Node cannot load TypeScript. Tests alias this package back to `src` so a
 * change needs no rebuild — see vitest.config.ts.
 */
export * from './domain/statuses.js'
export * from './domain/records.js'
export * from './dto/chargers.js'
export * from './dto/commands.js'
export * from './dto/config-keys.js'
export * from './dto/events.js'
export * from './dto/problem.js'
export * from './dto/responses.js'
export * from './dto/sessions.js'
