/**
 * Two suites, two environments.
 *
 * The server tests run in Node and must keep running there: they open real
 * SQLite files and real sockets, and a DOM shim around them would be both
 * slower and a lie. The web tests need a document. Vitest runs one environment
 * per project, so the split is the only way to have both without paying jsdom's
 * startup on every server test.
 */
export default ['./vitest.config.ts', './apps/web/vitest.config.ts']
