import type { ChargerRecord } from '@turing/shared'

import type { Skew } from '../registry/clock-skew.js'
import type { BootEvent } from '../registry/boot.js'
import type { ConnectorMismatch } from '../registry/status.js'
import type { OnboardingReport } from '../onboarding/sequence.js'

/**
 * What the server tells whoever started it.
 *
 * Nothing in the registry or the onboarding sequence logs anything itself:
 * each reports what it did and the process decides what that is worth. A test
 * collects these in an array; `main` writes them to the console; a later phase
 * can push them to a browser without any of those files changing.
 */
export interface CsmsEvents {
  /** A charger said hello and was given an answer. */
  readonly onBoot?: (event: BootEvent) => void
  /** A charger's clock disagrees with ours by more than a few minutes. */
  readonly onSkew?: (skew: Skew) => void
  /** A charger reported a connector the operator never entered. */
  readonly onConnectorMismatch?: (mismatch: ConnectorMismatch) => void
  /** An onboarding run finished, however it finished. */
  readonly onOnboardingReport?: (report: OnboardingReport) => void
  /** An onboarding run threw, which is a defect rather than a charger's doing. */
  readonly onOnboardingFailed?: (identity: string, cause: unknown) => void
  /** A charger stopped talking to us for long enough to be presumed gone. */
  readonly onWentOffline?: (charger: ChargerRecord) => void
}
