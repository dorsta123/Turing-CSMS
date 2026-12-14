import type { ChargerRecord, CreateChargerInput } from '@turing/shared'

import { generateAuthKey, hashAuthKey } from '../auth/auth-key.js'
import type { Db } from '../db/open.js'
import { chargerRepo, connectorRepo } from '../db/repo/index.js'

export type CreateChargerResult =
  | { readonly ok: true, readonly charger: ChargerRecord, readonly authKey: string }
  | { readonly ok: false, readonly reason: 'duplicate-identity' }

export interface CreateChargerOptions {
  readonly db: Db
  /** Overridable so a test can assert on a known key. */
  readonly newAuthKey?: () => string
}

/**
 * Create a charger, and hand back the one copy of its key.
 *
 * The key is generated here rather than chosen by the operator: it is a
 * machine credential typed into a charger's configuration page once, so there
 * is nothing to gain from it being memorable and a great deal to lose. Only
 * its hash is stored, which is why this is the only place the key itself ever
 * exists — if the operator loses it, a new one has to be issued.
 *
 * A charger starts Pending, never Accepted. It is a row that says "we expect
 * this charger to call", and nothing more is claimed until it does and is
 * onboarded.
 *
 * The whole thing is one transaction. A charger with no connector rows would
 * show in the UI as a charger with nothing to charge from, and a connector row
 * with no charger cannot exist at all — so neither half is worth having
 * without the other.
 */
export const createCharger = (
  options: CreateChargerOptions,
  input: CreateChargerInput
): CreateChargerResult => {
  const { db, newAuthKey = generateAuthKey } = options
  const authKey = newAuthKey()

  const created = db.transaction(tx => {
    // Checked inside the transaction rather than before it: SQLite allows one
    // writer, so this is the only way the answer cannot go stale between the
    // check and the insert.
    if (chargerRepo.findChargerByIdentity(tx, input.identity) != null) {
      return undefined
    }

    const row = chargerRepo.insertCharger(tx, {
      identity: input.identity,
      authKeyHash: hashAuthKey(authKey),
      vendor: input.vendor,
      model: input.model,
      serialNumber: input.serialNumber,
      firmwareVersion: input.firmwareVersion,
      connectorCount: input.connectorCount,
      heartbeatIntervalS: input.heartbeatIntervalS,
    })
    // One row per connector, plus connector 0, so the UI has something to show
    // before the charger has ever spoken.
    connectorRepo.createConnectorRows(tx, row.id, row.connectorCount)
    return row
  })

  if (created == null) {
    return { ok: false, reason: 'duplicate-identity' }
  }
  return { ok: true, charger: chargerRepo.toRecord(created), authKey }
}
