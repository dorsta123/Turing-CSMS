import type { ChargerRecord } from '@turing/shared'

import { generateAuthKey, hashAuthKey } from '../auth/auth-key.js'
import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'

export interface ReissueOptions {
  readonly db: Db
  /** Overridable so a test can assert on a known key. */
  readonly newAuthKey?: () => string
}

export interface ReissuedKey {
  readonly charger: ChargerRecord
  readonly authKey: string
}

/**
 * Issue a charger a new key, and make the old one stop working.
 *
 * Only a hash is stored, so a key the operator has lost cannot be shown again
 * — without this, a mistyped password meant a charger that could never
 * connect and a row that could only be fixed by deleting it.
 *
 * The old key stops working the moment this returns, before the charger has
 * been told the new one. That is the right way round: the alternative is a
 * window in which two keys open the same session, and a credential that was
 * replaced because it leaked would still be live. A charger already connected
 * keeps its session — the key is checked at the upgrade, not per frame — and
 * is refused the next time it reconnects, which is exactly when an operator
 * would be entering the new one.
 */
export const reissueAuthKey = (
  options: ReissueOptions,
  identity: string
): ReissuedKey | undefined => {
  const { db, newAuthKey = generateAuthKey } = options
  const existing = chargerRepo.findChargerByIdentity(db, identity)
  if (existing == null) {
    return undefined
  }

  const authKey = newAuthKey()
  const updated = chargerRepo.updateCharger(db, existing.id, {
    authKeyHash: hashAuthKey(authKey),
  })
  return { charger: chargerRepo.toRecord(updated ?? existing), authKey }
}
