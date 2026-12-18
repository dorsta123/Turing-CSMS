import type { Db } from '../db/open.js'
import { configKeyRepo } from '../db/repo/index.js'
import type { CommandRunner, RunOptions } from './command-runner.js'
import { type DesiredKey, planConfigWrites, desiredConfig } from './desired-config.js'

/** What a charger reports for one key in a GetConfiguration response. */
interface ReportedKey {
  key?: unknown
  value?: unknown
  readonly?: unknown
}

/**
 * The keys a GetConfiguration answer reports, in the shape we store them.
 *
 * Entries with no usable key are dropped rather than refused: one malformed
 * entry from a charger is no reason to discard the forty good ones beside it.
 */
export const reportedKeysOf = (
  payload: Record<string, unknown>
): { key: string, value: string | undefined, readonly: boolean }[] => {
  const reported = Array.isArray(payload.configurationKey)
    ? (payload.configurationKey as ReportedKey[])
    : []
  return reported.flatMap(entry =>
    typeof entry?.key === 'string' && entry.key.length > 0
      ? [
          {
            key: entry.key,
            value: typeof entry.value === 'string' ? entry.value : undefined,
            readonly: entry.readonly === true,
          },
        ]
      : []
  )
}

/**
 * Read every configuration key the charger has and store it.
 *
 * The request carries no `key` list on purpose: with none, the charger returns
 * everything it supports, which is the only way to learn what it supports.
 * Asking for named keys would only confirm what we already assumed.
 */
export const readAllConfig = async (
  db: Db,
  chargerId: number,
  run: CommandRunner,
  options: RunOptions,
  at: Date
): Promise<boolean> => {
  const result = await run('GetConfiguration', {}, options)
  if (result.status !== 'Accepted') {
    return false
  }

  configKeyRepo.recordConfigKeys(db, chargerId, reportedKeysOf(result.payload), at)
  return true
}

export interface ConfigWriteOutcome {
  readonly written: readonly string[]
  readonly refused: readonly string[]
  readonly skipped: readonly { readonly key: string, readonly reason: string }[]
  /** True when any key answered RebootRequired. */
  readonly rebootRequired: boolean
}

/**
 * Write the keys worth writing and report what the charger did with them.
 *
 * `RebootRequired` is a success, not a failure: the charger accepted the value
 * and will apply it after a restart. It is collected rather than acted on here
 * so that the whole batch is written before anything reboots.
 *
 * A key the charger accepted is written back to our copy of its configuration,
 * because otherwise the stored value stays whatever the charger reported
 * minutes ago and the operator reads a number we have since changed. A key
 * answering RebootRequired is deliberately left alone: the charger is still
 * running on the old value until it restarts, and that is the truth.
 */
export const writeDesiredConfig = async (
  db: Db,
  chargerId: number,
  heartbeatIntervalS: number,
  run: CommandRunner,
  options: RunOptions,
  at: Date
): Promise<ConfigWriteOutcome> => {
  const plan = planConfigWrites(desiredConfig(heartbeatIntervalS), configKeyRepo.listConfigKeys(db, chargerId))
  const written: string[] = []
  const refused: string[] = []
  let rebootRequired = false

  for (const want of plan.toWrite) {
    const result = await run('ChangeConfiguration', { key: want.key, value: want.value }, options)
    if (result.payload.status === 'RebootRequired') {
      rebootRequired = true
      written.push(want.key)
    } else if (result.status === 'Accepted') {
      written.push(want.key)
      configKeyRepo.recordConfigKeys(
        db,
        chargerId,
        [{ key: want.key, value: want.value, readonly: false }],
        at
      )
    } else {
      refused.push(want.key)
    }
  }

  return { written, refused, skipped: plan.skipped, rebootRequired }
}

export type { DesiredKey }

/**
 * Ask the charger to re-send a StatusNotification for each connector.
 *
 * Without this, a charger that changed state while we were not listening would
 * sit in the UI showing whatever it last told us, which could be hours stale.
 * Connector 0 is included: it is the charge point itself, and its availability
 * is a different fact from any socket's.
 */
export const resyncConnectorStatus = async (
  connectorCount: number,
  run: CommandRunner,
  options: RunOptions
): Promise<number> => {
  let asked = 0
  for (let connectorId = 0; connectorId <= connectorCount; connectorId += 1) {
    const result = await run(
      'TriggerMessage',
      { requestedMessage: 'StatusNotification', connectorId },
      options
    )
    if (result.status === 'Accepted') {
      asked += 1
    }
  }
  return asked
}
