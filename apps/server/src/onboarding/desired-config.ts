import type { ConfigKeyRecord } from '@turing/shared'

export interface DesiredKey {
  readonly key: string
  readonly value: string
  readonly why: string
}

/**
 * What we want a charger configured as, and why each one.
 *
 * Every value here exists to make a later phase possible, which is why they
 * are set at onboarding rather than when that phase needs them: a charger only
 * accepts configuration reliably while it is quiet.
 */
export const desiredConfig = (heartbeatIntervalS: number): readonly DesiredKey[] => [
  {
    key: 'MeterValueSampleInterval',
    value: '60',
    why: 'a sample a minute is enough to draw a session curve and little enough to store',
  },
  {
    key: 'MeterValuesSampledData',
    value: 'Energy.Active.Import.Register,Power.Active.Import,SoC',
    why: 'energy is what gets billed, power draws the curve, SoC is what the driver asks about',
  },
  {
    key: 'HeartbeatInterval',
    value: String(heartbeatIntervalS),
    // The charger is told this in BootNotification too. Writing it here as
    // well is not redundant: a charger that reboots without reaching us keeps
    // its stored value, and this is what makes that value ours.
    why: 'so the watchdog and the charger agree on what silence means',
  },
  {
    key: 'AuthorizeRemoteTxRequests',
    value: 'false',
    why: 'a remote start we initiated needs no second Authorize round-trip',
  },
]

export type SkipReason = 'readonly' | 'unsupported' | 'already-set'

export interface ConfigPlan {
  readonly toWrite: readonly DesiredKey[]
  readonly skipped: readonly { readonly key: string, readonly reason: SkipReason }[]
}

/**
 * Decide which keys are worth writing, given what the charger just reported.
 *
 * Three reasons not to write one, and the distinction matters to whoever reads
 * the checklist afterwards:
 *
 * - the charger does not have the key at all, so writing it would earn a
 *   NotSupported that tells us nothing we did not already know
 * - the charger says it is read-only, so the write would be refused; this is
 *   the charger's own answer, not our guess
 * - it already holds the value we wanted, so there is nothing to do
 */
export const planConfigWrites = (
  desired: readonly DesiredKey[],
  reported: readonly ConfigKeyRecord[]
): ConfigPlan => {
  const byKey = new Map(reported.map(key => [key.key, key]))
  const toWrite: DesiredKey[] = []
  const skipped: { key: string, reason: SkipReason }[] = []

  for (const want of desired) {
    const have = byKey.get(want.key)
    if (have == null) {
      skipped.push({ key: want.key, reason: 'unsupported' })
    } else if (have.readonly) {
      skipped.push({ key: want.key, reason: 'readonly' })
    } else if (have.value === want.value) {
      skipped.push({ key: want.key, reason: 'already-set' })
    } else {
      toWrite.push(want)
    }
  }

  return { toWrite, skipped }
}
