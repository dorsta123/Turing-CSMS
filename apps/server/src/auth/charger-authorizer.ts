import type { Db } from '../db/open.js'
import { chargerRepo, connectorRepo, settingsRepo } from '../db/repo/index.js'
import { type AuthAttempt, type AuthDecision, type Authorizer, REFUSED } from './authorizer.js'
import { hashAuthKey, verifyAuthKey } from './auth-key.js'
import { parseBasicAuth } from './basic-auth.js'

/**
 * A hash of nothing in particular, used to spend the same scrypt time on an
 * identity we have never heard of as on one we have.
 *
 * Without it, an unknown identity would answer in microseconds and a known one
 * in milliseconds, which is a charger-enumeration oracle for anyone who can
 * reach the port.
 */
const DECOY_HASH = hashAuthKey('decoy')

export interface AuthorizerOptions {
  readonly db: Db
  /** Default connector count for a charger adopted on first contact. */
  readonly adoptedConnectorCount?: number
}

const refuse = (reason: string): AuthDecision => ({ ok: false, status: 401, reason })

/**
 * The real authorizer: look the identity up, check its password.
 *
 * Every refusal carries the same reason. Distinguishing "no such charger" from
 * "wrong password" would tell a caller which identities exist, and a charger
 * cannot act on the difference anyway.
 *
 * Registration status deliberately does not gate the upgrade. A Rejected
 * charger is still allowed to connect, because the only way to tell it that it
 * is rejected is to answer its BootNotification — refusing the socket would
 * leave it retrying forever with no idea why.
 */
export const chargerAuthorizer = (options: AuthorizerOptions): Authorizer => {
  const { db, adoptedConnectorCount = 1 } = options

  return (attempt: AuthAttempt): AuthDecision => {
    const credentials = parseBasicAuth(attempt.authorization)
    if (credentials == null) {
      return refuse('no usable HTTP Basic credentials')
    }

    // The username must be the identity in the URL. Without this check, any
    // charger's credentials would open a session as any other identity.
    if (credentials.username !== attempt.identity) {
      verifyAuthKey(credentials.password, DECOY_HASH)
      return refuse(REFUSED)
    }

    const existing = chargerRepo.findChargerByIdentity(db, attempt.identity)
    if (existing != null) {
      return verifyAuthKey(credentials.password, existing.authKeyHash)
        ? { ok: true, chargerId: existing.id }
        : refuse(REFUSED)
    }

    if (!settingsRepo.readSettings(db).allowUnknownChargers) {
      verifyAuthKey(credentials.password, DECOY_HASH)
      return refuse(REFUSED)
    }

    // Lab convenience, off by default: adopt the charger and trust the
    // password it chose for itself, because there is no operator in the loop
    // to have issued one. It still lands Pending, so nothing is configured
    // until a human approves it.
    const adopted = chargerRepo.insertCharger(db, {
      identity: attempt.identity,
      authKeyHash: hashAuthKey(credentials.password),
      connectorCount: adoptedConnectorCount,
      heartbeatIntervalS: 300,
      registrationStatus: 'Pending',
    })
    connectorRepo.createConnectorRows(db, adopted.id, adopted.connectorCount)
    return { ok: true, chargerId: adopted.id }
  }
}
