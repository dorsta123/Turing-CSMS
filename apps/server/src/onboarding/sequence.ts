import { randomUUID } from 'node:crypto'

import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'
import type { CommandRunner } from './command-runner.js'
import { readAllConfig, resyncConnectorStatus, writeDesiredConfig } from './steps.js'

export type OnboardingOutcome = 'onboarded' | 'rebooting' | 'disconnected' | 'no-such-charger'

export interface OnboardingReport {
  readonly runId: string
  readonly chargerId: number
  readonly outcome: OnboardingOutcome
  readonly configRead: boolean
  readonly written: readonly string[]
  readonly refused: readonly string[]
  readonly statusAsked: number
}

export interface SequenceOptions {
  readonly db: Db
  readonly now?: () => Date
  readonly onReport?: (report: OnboardingReport) => void
}

/**
 * Configure a charger and mark it Accepted.
 *
 * Best-effort throughout: a charger that answers NotSupported to everything
 * still finishes onboarded. That is deliberate rather than lax — real chargers
 * support wildly different subsets of OCPP, and refusing to onboard one
 * because it lacks a key we wanted would make the tool useless against most
 * of the field. Every step is recorded against the run, so "onboarded" never
 * means "everything worked", only "we did what this charger allowed".
 *
 * A key that answers RebootRequired ends the run early: the charger is reset
 * and left wanting onboarding, and its next BootNotification starts again from
 * step one. Resuming mid-sequence would need persisted progress and a
 * reconnect timeout; re-running needs neither, because every step is
 * idempotent — reading configuration twice costs one extra call, and writing a
 * value the charger already holds is skipped by the plan.
 *
 * A charger that drops mid-run is the one case that does not finish
 * onboarded. Accepted is a promise to the charger that it may stop asking, and
 * making that promise to a charger that never heard the configuration would
 * leave it running unconfigured until someone noticed. It stays Pending and
 * wanting onboarding, which its next boot acts on.
 */
export const runOnboarding = async (
  options: SequenceOptions,
  chargerId: number,
  run: CommandRunner
): Promise<OnboardingReport> => {
  const { db, now = () => new Date(), onReport } = options
  const runId = randomUUID()
  const runOptions = { onboardingRunId: runId }

  const charger = chargerRepo.findChargerById(db, chargerId)
  if (charger == null) {
    const report: OnboardingReport = {
      runId,
      chargerId,
      outcome: 'no-such-charger',
      configRead: false,
      written: [],
      refused: [],
      statusAsked: 0,
    }
    onReport?.(report)
    return report
  }

  const configRead = await readAllConfig(db, chargerId, run, runOptions, now())

  const writes = await writeDesiredConfig(
    db,
    chargerId,
    charger.heartbeatIntervalS,
    run,
    runOptions,
    now()
  )

  if (writes.rebootRequired) {
    await run('Reset', { type: 'Soft' }, runOptions)
    // Still wanting onboarding, and still Pending: the run begins again when
    // the charger comes back and says hello.
    chargerRepo.updateCharger(db, chargerId, { needsOnboarding: true })
    const report: OnboardingReport = {
      runId,
      chargerId,
      outcome: 'rebooting',
      configRead,
      written: writes.written,
      refused: writes.refused,
      statusAsked: 0,
    }
    onReport?.(report)
    return report
  }

  const statusAsked = await resyncConnectorStatus(charger.connectorCount, run, runOptions)

  if (chargerRepo.findChargerById(db, chargerId)?.connectionStatus !== 'Online') {
    const report: OnboardingReport = {
      runId,
      chargerId,
      outcome: 'disconnected',
      configRead,
      written: writes.written,
      refused: writes.refused,
      statusAsked,
    }
    onReport?.(report)
    return report
  }

  chargerRepo.updateCharger(db, chargerId, {
    registrationStatus: 'Accepted',
    needsOnboarding: false,
    onboardedAt: now().toISOString(),
  })

  const report: OnboardingReport = {
    runId,
    chargerId,
    outcome: 'onboarded',
    configRead,
    written: writes.written,
    refused: writes.refused,
    statusAsked,
  }
  onReport?.(report)
  return report
}
