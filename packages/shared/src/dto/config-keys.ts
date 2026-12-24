/**
 * The configuration keys an operator reads and sets, and what each will accept.
 *
 * Separate from the command schemas that carry them: the server validates
 * against these rules, the UI explains them before anything is sent, and the
 * onboarding sequence writes the same keys. One definition for all three.
 */

/**
 * The bounds on a heartbeat interval, in seconds, wherever one is set.
 *
 * Ten seconds is as chatty as a charger should be asked to be; a day is past
 * anything useful, and the watchdog presumes a charger gone after a few missed
 * beats, so a larger value would hide a dead charger for days.
 */
export const HEARTBEAT_INTERVAL_MIN_S = 10
export const HEARTBEAT_INTERVAL_MAX_S = 86_400

/** The configuration key OCPP 1.6 names the heartbeat interval with (§9.1.15). */
export const HEARTBEAT_INTERVAL_KEY = 'HeartbeatInterval'

/**
 * How often a charger samples its meter during a transaction (§9.1.20).
 * 0 is meaningful: it tells the charger to send no sampled meter values at all.
 */
export const METER_VALUE_SAMPLE_INTERVAL_KEY = 'MeterValueSampleInterval'
export const METER_VALUE_SAMPLE_INTERVAL_MAX_S = 86_400

/** Which measurands those samples carry, as a comma-separated list (§9.1.18). */
export const METER_VALUES_SAMPLED_DATA_KEY = 'MeterValuesSampledData'

/** Every measurand OCPP 1.6 defines (§7.31), in the spec's own order. */
export const MEASURANDS = [
  'Current.Export',
  'Current.Import',
  'Current.Offered',
  'Energy.Active.Export.Register',
  'Energy.Active.Import.Register',
  'Energy.Reactive.Export.Register',
  'Energy.Reactive.Import.Register',
  'Energy.Active.Export.Interval',
  'Energy.Active.Import.Interval',
  'Energy.Reactive.Export.Interval',
  'Energy.Reactive.Import.Interval',
  'Frequency',
  'Power.Active.Export',
  'Power.Active.Import',
  'Power.Factor',
  'Power.Offered',
  'Power.Reactive.Export',
  'Power.Reactive.Import',
  'RPM',
  'SoC',
  'Temperature',
  'Voltage',
] as const

export type Measurand = (typeof MEASURANDS)[number]

/** The configuration keys an operator reads and sets from the UI. */
export const OPERATOR_CONFIG_KEYS = [
  HEARTBEAT_INTERVAL_KEY,
  METER_VALUE_SAMPLE_INTERVAL_KEY,
  METER_VALUES_SAMPLED_DATA_KEY,
] as const

const wholeSecondsProblem = (value: string, key: string, min: number, max: number) =>
  /^\d+$/.test(value) && Number(value) >= min && Number(value) <= max
    ? undefined
    : `${key} must be a whole number of seconds from ${min} to ${max}`

const measurandListProblem = (key: string, value: string): string | undefined => {
  // A CSL in OCPP has no spaces; one with spaces is a typo a charger may
  // or may not forgive, so it is refused here rather than gambled on.
  const items = value.split(',')
  if (value === '' || items.some(item => item === '')) {
    return `${key} must list at least one measurand, separated by commas`
  }
  const unknown = items.filter(item => !(MEASURANDS as readonly string[]).includes(item))
  if (unknown.length > 0) {
    return `${key} has measurands OCPP 1.6 does not define: ${unknown.join(', ')}`
  }
  if (new Set(items).size !== items.length) return `${key} names a measurand twice`
  return undefined
}

/**
 * What is wrong with a value for a key we know the meaning of, or undefined.
 *
 * One function for both sides: the server refuses what it returns a problem
 * for, and the UI explains the same problem before anything is sent. Keys we
 * do not know are left to the charger, which is the authority on its own
 * configuration.
 */
export const configValueProblem = (key: string, value: string): string | undefined => {
  switch (key) {
    case HEARTBEAT_INTERVAL_KEY:
      return wholeSecondsProblem(value, key, HEARTBEAT_INTERVAL_MIN_S, HEARTBEAT_INTERVAL_MAX_S)
    case METER_VALUE_SAMPLE_INTERVAL_KEY:
      return wholeSecondsProblem(value, key, 0, METER_VALUE_SAMPLE_INTERVAL_MAX_S)
    case METER_VALUES_SAMPLED_DATA_KEY:
      return measurandListProblem(key, value)
    default:
      return undefined
  }
}
