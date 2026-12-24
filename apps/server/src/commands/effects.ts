import { type ChargerRecord, HEARTBEAT_INTERVAL_KEY, type SendCommandInput } from '@turing/shared'

import type { Db } from '../db/open.js'
import { chargerRepo, configKeyRepo } from '../db/repo/index.js'
import type { CommandResult } from '../onboarding/command-runner.js'
import { reportedKeysOf } from '../onboarding/steps.js'

export interface EffectDeps {
  readonly db: Db
  readonly now?: () => Date
  /** Tell open browsers the charger changed. */
  readonly announceCharger?: (charger: ChargerRecord) => void
}

/**
 * Bring our own state in line with what an operator's command did.
 *
 * Only what the charger confirmed is written. A ChangeConfiguration answered
 * RebootRequired is left alone, as onboarding leaves it: the charger is still
 * running on the old value until it restarts, and that is the truth.
 *
 * HeartbeatInterval is written to the charger row as well as to its copy of the
 * configuration, because the row is what we act on: the watchdog's silence
 * limit, the interval in the next BootNotification reply, and the value
 * onboarding writes back. Left behind, a charger set to beat every 300s would
 * be presumed gone by a watchdog still expecting 30s, and its next boot would
 * quietly put the old value back.
 */
export const applyCommandEffects = (
  deps: EffectDeps,
  chargerId: number,
  command: SendCommandInput,
  result: CommandResult
): void => {
  const at = (deps.now ?? (() => new Date()))()

  if (command.action === 'GetConfiguration') {
    if (result.status !== 'Accepted') return
    configKeyRepo.recordConfigKeys(deps.db, chargerId, reportedKeysOf(result.payload), at)
    return
  }

  // Nothing of ours to change: what a trigger asks for arrives as a message of
  // its own and is handled as one, wherever it came from. The trigger being
  // accepted is not that message having arrived (§5.4).
  if (command.action === 'TriggerMessage') return

  // The same reasoning, and it is the whole point of the two-stage status: a
  // charger accepting a remote start or stop is not a transaction having
  // started or ended. Our state moves when the charger says so, in its own
  // StartTransaction or StopTransaction. Writing anything here would record an
  // intention as though it were an outcome.
  if (
    command.action === 'RemoteStartTransaction' ||
    command.action === 'RemoteStopTransaction'
  ) {
    return
  }

  // ChangeConfiguration: `Accepted` exactly, not the runner's broader outcome,
  // which counts RebootRequired and NotSupported as answers rather than
  // refusals.
  if (result.payload.status !== 'Accepted') return

  const { key, value } = command.payload
  configKeyRepo.recordConfigKeys(deps.db, chargerId, [{ key, value, readonly: false }], at)

  if (key === HEARTBEAT_INTERVAL_KEY) {
    const updated = chargerRepo.updateCharger(deps.db, chargerId, {
      heartbeatIntervalS: Number(value),
    })
    if (updated != null) deps.announceCharger?.(chargerRepo.toRecord(updated))
  }
}
