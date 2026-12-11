import { applyMigrations } from '../../apps/server/src/db/migrate-runner.js'
import { IN_MEMORY, openDatabase, type OpenDatabase } from '../../apps/server/src/db/open.js'
import { hashAuthKey } from '../../apps/server/src/auth/auth-key.js'
import { chargerRepo, connectorRepo } from '../../apps/server/src/db/repo/index.js'

/** A migrated, empty database of its own, gone when `close()` is called. */
export const freshDb = (): OpenDatabase => {
  const opened = openDatabase(IN_MEMORY)
  applyMigrations(opened.db)
  return opened
}

export const TEST_AUTH_KEY = 'test-auth-key'

/** A charger row plus its connector rows, as the API would have created them. */
export const seedCharger = (
  opened: OpenDatabase,
  overrides: Partial<Parameters<typeof chargerRepo.insertCharger>[1]> = {}
) => {
  const row = chargerRepo.insertCharger(opened.db, {
    identity: 'CS-1',
    authKeyHash: hashAuthKey(TEST_AUTH_KEY),
    connectorCount: 2,
    heartbeatIntervalS: 300,
    ...overrides,
  })
  connectorRepo.createConnectorRows(opened.db, row.id, row.connectorCount)
  return row
}
