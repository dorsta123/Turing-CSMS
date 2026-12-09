/**
 * The ten RPC error codes of OCPP-J 1.6 (§4.3 of the OCPP-J specification).
 *
 * `OccurenceConstraintViolation` is misspelled in the specification itself.
 * The misspelling is what goes on the wire, so it is kept verbatim.
 */
export const OCPP_ERROR_CODES = [
  'NotImplemented',
  'NotSupported',
  'InternalError',
  'ProtocolError',
  'SecurityError',
  'FormationViolation',
  'PropertyConstraintViolation',
  'OccurenceConstraintViolation',
  'TypeConstraintViolation',
  'GenericError',
] as const

export type OcppErrorCode = (typeof OCPP_ERROR_CODES)[number]

/**
 * An error that can be returned to a charge point as a CALLERROR frame.
 *
 * `code` becomes the frame's errorCode, `message` its errorDescription and
 * `details` its errorDetails. Framing is 0.2's job; this type only carries
 * the three pieces so nothing downstream has to invent them.
 */
export class OcppError extends Error {
  readonly code: OcppErrorCode
  readonly details: Record<string, unknown>

  constructor (code: OcppErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'OcppError'
    this.code = code
    this.details = details
  }
}
