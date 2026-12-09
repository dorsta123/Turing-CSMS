/**
 * The ten RPC error codes of OCPP-J 1.6, Table 7 of the OCPP-J specification.
 *
 * Spelled exactly as they go on the wire. `OccurrenceConstraintViolation` has
 * two r's — some implementations and a lot of folklore use `Occurence...`, but
 * every occurrence in the 1.6 and 2.x specifications uses the correct spelling,
 * and so does the reference simulator we test against.
 */
export const OCPP_ERROR_CODES = [
  'NotImplemented',
  'NotSupported',
  'InternalError',
  'ProtocolError',
  'SecurityError',
  'FormationViolation',
  'PropertyConstraintViolation',
  'OccurrenceConstraintViolation',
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
