import type { Handler, HandlerContext } from './handlers.js'

/**
 * What OCPP calls a measurand when the charger does not say.
 *
 * §6.21 makes `measurand` optional and defines its absence as the energy
 * register, which is also the reading everything charts. Defaulting here keeps
 * that assumption in one place rather than in every query.
 */
export const DEFAULT_MEASURAND = 'Energy.Active.Import.Register'

/** One sampled value, flattened out of the two arrays that carried it. */
export interface SampledReading {
  readonly identity: string
  /** Null when the charger sent readings for a transaction we do not know. */
  readonly ocppTransactionId: number | null
  readonly connectorId: number
  /** The charger's own clock: when the meter was actually read. */
  readonly sampledAt: Date
  /** Ours: when the reading reached us. */
  readonly receivedAt: Date
  readonly measurand: string
  readonly phase: string | null
  readonly unit: string | null
  readonly context: string | null
  readonly location: string | null
  readonly value: number
}

/** A value the charger sent that is not a number, and so cannot be stored. */
export interface UnstorableReading {
  readonly identity: string
  readonly measurand: string
  /** Exactly what arrived, so an operator can see why it was not kept. */
  readonly rawValue: string
  readonly format: string | null
}

export interface MeterValuesPort {
  readonly recordReadings: (readings: readonly SampledReading[]) => void
}

export interface MeterOptions {
  readonly meter: MeterValuesPort
  /**
   * Called for each value that would not parse. Not an error path: OCPP allows
   * `format: SignedData`, whose value is a signed blob rather than a number.
   */
  readonly onUnstorable?: (reading: UnstorableReading) => void
  /**
   * Called when a reading names a transaction, which is evidence that the
   * charge the charger announced is really happening.
   *
   * The frame is the proof, not the values in it: a charge point does not
   * sample a transaction it is not running. So this fires even when every
   * sampled value was unstorable, and does not wait to see a non-zero power.
   */
  readonly onChargeProven?: (ocppTransactionId: number) => void
}

interface RawSample {
  readonly value: string
  readonly measurand?: string
  readonly phase?: string
  readonly unit?: string
  readonly context?: string
  readonly location?: string
  readonly format?: string
}

interface RawMeterValue {
  readonly timestamp: string
  readonly sampledValue: readonly RawSample[]
}

/**
 * Store what the meters said.
 *
 * The frame nests two arrays — several timestamps, several values at each —
 * and this flattens them into one reading per value. Nothing is filtered:
 * every measurand, phase, unit and context the charger sent is kept, because a
 * reading discarded at the boundary cannot be reconsidered later, and which
 * measurands matter is a question that changes.
 *
 * `value` arrives as a string and is parsed here rather than by every caller,
 * since every question asked of a reading is arithmetic. A value that is not a
 * number is dropped rather than stored as zero: zero is a measurement, and a
 * fabricated one reads exactly like a real one. Dropping the single value
 * rather than refusing the frame is deliberate too — a charger refused here
 * retries the whole batch, and the other readings in it were fine.
 *
 * The reply is `{}`. MeterValuesResponse declares no properties and forbids
 * extras, so anything else would be refused by our own gate on the way out.
 */
export const meterValuesHandler = (options: MeterOptions): Handler => {
  const { meter, onUnstorable, onChargeProven } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    const connectorId = payload.connectorId as number
    const ocppTransactionId = (payload.transactionId as number | undefined) ?? null
    const meterValues = (payload.meterValue as readonly RawMeterValue[] | undefined) ?? []

    const readings: SampledReading[] = []

    for (const meterValue of meterValues) {
      const sampledAt = new Date(meterValue.timestamp)

      for (const sample of meterValue.sampledValue) {
        const measurand = sample.measurand ?? DEFAULT_MEASURAND
        const value = Number(sample.value)

        if (!Number.isFinite(value)) {
          onUnstorable?.({
            identity: context.identity,
            measurand,
            rawValue: sample.value,
            format: sample.format ?? null,
          })
          continue
        }

        readings.push({
          identity: context.identity,
          ocppTransactionId,
          connectorId,
          sampledAt,
          receivedAt: context.receivedAt,
          measurand,
          phase: sample.phase ?? null,
          unit: sample.unit ?? null,
          context: sample.context ?? null,
          location: sample.location ?? null,
          value,
        })
      }
    }

    meter.recordReadings(readings)
    if (ocppTransactionId != null) onChargeProven?.(ocppTransactionId)
    return {}
  }
}
