import type { ChargerRecord } from '@turing/shared'

import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'

export type Decision = 'approved' | 'rejected'

export interface ApprovalOptions {
  readonly db: Db
  /**
   * Start an onboarding run for a charger that is connected now. Returns
   * false when it is not, in which case the run waits for its next boot.
   */
  readonly onboardNow?: (chargerId: number) => boolean
}

/**
 * Approve a charger, and configure it if it is listening.
 *
 * Approval does not set Accepted. It sets the *intention* to accept, and the
 * onboarding run is what finishes the job — because a charger has to be
 * configured before it is told it was accepted, and Accepted is the answer
 * that makes it stop asking.
 *
 * A charger that is offline when it is approved is not a problem and not an
 * error: it is left wanting onboarding, and its next BootNotification picks
 * the work up. The operator does not have to wait by the screen for it.
 */
export const approveCharger = (
  options: ApprovalOptions,
  identity: string
): { readonly charger: ChargerRecord, readonly onboardingStarted: boolean } | undefined => {
  const { db, onboardNow } = options
  const existing = chargerRepo.findChargerByIdentity(db, identity)
  if (existing == null) {
    return undefined
  }

  const updated = chargerRepo.updateCharger(db, existing.id, { needsOnboarding: true })
  const onboardingStarted = onboardNow?.(existing.id) ?? false

  // Re-read: an onboarding run that finished synchronously has already moved
  // the row on to Accepted, and returning the pre-run copy would show the
  // operator a charger still waiting.
  const fresh = chargerRepo.findChargerById(db, existing.id) ?? updated ?? existing
  return { charger: chargerRepo.toRecord(fresh), onboardingStarted }
}

/**
 * Refuse a charger.
 *
 * Takes effect at once, unlike approval: there is nothing to configure, and
 * the charger learns of it when it next asks. Any pending onboarding intent is
 * cleared, so a charger approved and then refused is not quietly configured
 * the next time it connects.
 */
export const rejectCharger = (
  options: ApprovalOptions,
  identity: string
): ChargerRecord | undefined => {
  const existing = chargerRepo.findChargerByIdentity(options.db, identity)
  if (existing == null) {
    return undefined
  }
  const updated = chargerRepo.updateCharger(options.db, existing.id, {
    registrationStatus: 'Rejected',
    needsOnboarding: false,
  })
  return chargerRepo.toRecord(updated ?? existing)
}
