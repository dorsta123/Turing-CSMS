import {
  type ChargerRecord,
  HEARTBEAT_INTERVAL_KEY,
  HEARTBEAT_INTERVAL_MAX_S,
  HEARTBEAT_INTERVAL_MIN_S,
  MEASURANDS,
  METER_VALUE_SAMPLE_INTERVAL_KEY,
  METER_VALUE_SAMPLE_INTERVAL_MAX_S,
  METER_VALUES_SAMPLED_DATA_KEY,
} from '@turing/shared'

export type Editor =
  | { readonly kind: 'seconds', readonly min: number, readonly max: number }
  | { readonly kind: 'measurands' }

/**
 * One configuration key as the operator works with it, in both the Get and
 * the Change configuration cards. What a valid value is lives in the shared
 * `configValueProblem`, so the server and this screen cannot disagree on it.
 */
export interface ConfigKeySpec {
  readonly key: string
  readonly purpose: string
  readonly editor: Editor
  /** A value in words, as the outcome lines and the facts say it. */
  readonly show: (value: string) => string
  /** What an Accepted ChangeConfiguration means, in words. */
  readonly accepted: (value: string) => string
  /** Where the editor starts, before the operator has changed anything. */
  readonly initial: (charger: ChargerRecord, reported: string | undefined) => string
  /** A second fact beside the charger's own value, where we hold one. */
  readonly expected?: (charger: ChargerRecord) => string
}

const seconds = (value: string): string => `${value} s`

const measurandList = (value: string): string => value.split(',').join(', ')

export const CONFIG_KEYS: readonly ConfigKeySpec[] = [
  {
    key: HEARTBEAT_INTERVAL_KEY,
    purpose: 'How often the charger sends a Heartbeat',
    editor: { kind: 'seconds', min: HEARTBEAT_INTERVAL_MIN_S, max: HEARTBEAT_INTERVAL_MAX_S },
    show: seconds,
    accepted: value => `Accepted. The charger now heartbeats every ${value} s.`,
    // From what the CSMS expects, not what the charger reported: that is the
    // value the watchdog and the BootNotification reply use.
    initial: charger => String(charger.heartbeatIntervalS),
    expected: charger => `every ${charger.heartbeatIntervalS} s`,
  },
  {
    key: METER_VALUE_SAMPLE_INTERVAL_KEY,
    purpose: 'How often the meter is sampled during a transaction; 0 turns sampling off',
    editor: { kind: 'seconds', min: 0, max: METER_VALUE_SAMPLE_INTERVAL_MAX_S },
    show: value => (value === '0' ? '0 s (no sampled meter values)' : seconds(value)),
    accepted: value =>
      value === '0'
        ? 'Accepted. The charger now sends no sampled meter values.'
        : `Accepted. The charger now samples its meter every ${value} s.`,
    initial: (_, reported) => reported ?? '60',
  },
  {
    key: METER_VALUES_SAMPLED_DATA_KEY,
    purpose: 'Which measurands each sampled meter value carries',
    editor: { kind: 'measurands' },
    show: measurandList,
    accepted: value => `Accepted. The charger now samples ${measurandList(value)}.`,
    // Only the measurands there are checkboxes for; anything else the charger
    // reported stays visible in what it last reported.
    initial: (_, reported) =>
      (reported ?? '')
        .split(',')
        .filter(item => (MEASURANDS as readonly string[]).includes(item))
        .join(','),
  },
]

/** What the charger said one key's value is, from a GetConfiguration answer. */
export const reportedValue = (response: Record<string, unknown>, key: string): string | undefined => {
  const keys = Array.isArray(response.configurationKey) ? response.configurationKey : []
  const entry = keys.find((k: unknown) => (k as { key?: unknown } | null)?.key === key) as
    | { value?: unknown }
    | undefined
  return typeof entry?.value === 'string' ? entry.value : undefined
}
