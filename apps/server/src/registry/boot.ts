import type { Db } from '../db/open.js'
import { chargerRepo } from '../db/repo/index.js'
import { OcppError } from '../ocpp/errors.js'
import type { Handler, HandlerContext } from '../ocpp/handlers.js'

/**
 * How soon to ask a Pending charger to come back.
 *
 * §4.2.1: when the status is not Accepted, `interval` is the minimum wait
 * before the charger sends another BootNotification — not a heartbeat period.
 * So a Pending charger gets a short one, because an operator's approval only
 * takes effect on its next boot and waiting five minutes to see it would make
 * the flow feel broken.
 */
export const PENDING_RETRY_S = 30

/** A charger we have refused should stop asking so often. */
export const REJECTED_RETRY_S = 300

export interface BootOptions {
  readonly db: Db
  readonly now?: () => Date
  /** Called after the row has been updated, with the decision we sent. */
  readonly onBoot?: (event: BootEvent) => void
}

export interface BootEvent {
  readonly chargerId: number
  readonly identity: string
  readonly status: 'Pending' | 'Accepted' | 'Rejected'
  readonly needsOnboarding: boolean
}

const text = (payload: Record<string, unknown>, key: string): string | undefined => {
  const value = payload[key]
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

/**
 * Answer a BootNotification from what the database says about this charger.
 *
 * What the charger reports is written down first and answered second, so a
 * charger that is refused has still told us what it is — which is exactly what
 * an operator needs in order to decide whether to accept it.
 *
 * The vendor and model are overwritten on every boot rather than only the
 * first: a charger that has been re-flashed or swapped for another unit under
 * the same identity is reporting the truth, and the expected values the
 * operator typed are a guess by comparison.
 */
export const registryBootHandler = (options: BootOptions): Handler => {
  const { db, now = () => new Date(), onBoot } = options

  return (payload: Record<string, unknown>, context: HandlerContext) => {
    const charger = chargerRepo.findChargerById(db, context.connection.chargerId)
    if (charger == null) {
      // The upgrade authorized this session against a row that has since gone.
      // Our problem, not the charger's, and it must not look like a refusal.
      throw new OcppError('InternalError', 'this session has no charger record', {
        identity: context.identity,
      })
    }

    const updated = chargerRepo.updateCharger(db, charger.id, {
      vendor: text(payload, 'chargePointVendor') ?? null,
      model: text(payload, 'chargePointModel') ?? null,
      // The spec has two serials. The charge point's own identifies the unit;
      // the charge box's identifies the enclosure and is deprecated in 1.6.
      serialNumber:
        text(payload, 'chargePointSerialNumber') ?? text(payload, 'chargeBoxSerialNumber') ?? null,
      firmwareVersion: text(payload, 'firmwareVersion') ?? null,
      connectionStatus: 'Online',
      lastSeenAt: now().toISOString(),
    })

    const status = (updated ?? charger).registrationStatus as BootEvent['status']
    const interval =
      status === 'Accepted'
        ? charger.heartbeatIntervalS
        : status === 'Pending'
          ? PENDING_RETRY_S
          : REJECTED_RETRY_S

    onBoot?.({
      chargerId: charger.id,
      identity: charger.identity,
      status,
      needsOnboarding: charger.needsOnboarding,
    })

    return { status, currentTime: now().toISOString(), interval }
  }
}
