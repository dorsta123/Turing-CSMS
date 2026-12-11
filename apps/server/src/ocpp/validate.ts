import type { ErrorObject } from 'ajv'

import { OcppError, type OcppErrorCode } from './errors.js'
import { type Direction, validatorFor } from './schema-registry.js'

/** Ajv keyword -> the OCPP error code that describes that class of failure. */
const CODE_BY_KEYWORD: Partial<Record<string, OcppErrorCode>> = {
  // Wrong shape: the PDU is not the structure the action defines.
  required: 'FormationViolation',
  additionalProperties: 'FormationViolation',
  additionalItems: 'FormationViolation',
  // Right shape, wrong data type.
  type: 'TypeConstraintViolation',
  // Right type, wrong number of them.
  minItems: 'OccurrenceConstraintViolation',
  maxItems: 'OccurrenceConstraintViolation',
  // Right type and cardinality, value not allowed.
  enum: 'PropertyConstraintViolation',
  maxLength: 'PropertyConstraintViolation',
  minLength: 'PropertyConstraintViolation',
  pattern: 'PropertyConstraintViolation',
  format: 'PropertyConstraintViolation',
  multipleOf: 'PropertyConstraintViolation',
  maximum: 'PropertyConstraintViolation',
  minimum: 'PropertyConstraintViolation',
  exclusiveMaximum: 'PropertyConstraintViolation',
  exclusiveMinimum: 'PropertyConstraintViolation',
}

/**
 * The first reported error decides the code. Ajv reports in schema order, so
 * the first is the outermost failure — the one a vendor should fix first.
 * Every error is still carried in `details.errors`.
 */
const codeFor = (errors: readonly ErrorObject[]): OcppErrorCode =>
  CODE_BY_KEYWORD[errors[0]?.keyword ?? ''] ?? 'FormationViolation'

const describe = (
  action: string,
  dir: Direction,
  errors: readonly ErrorObject[]
): string => {
  const first = errors[0]
  if (first == null) {
    return `${action} (${dir}) failed validation`
  }
  const where = first.instancePath === '' ? 'payload' : first.instancePath
  const rest = errors.length > 1 ? ` (and ${errors.length - 1} more)` : ''
  return `${action} (${dir}): ${where} ${first.message ?? 'is invalid'}${rest}`
}

/**
 * Throw unless `payload` is a legal OCPP 1.6 payload for this action.
 *
 * This is a gate, not a mapper: it never alters `payload`, never fills in
 * defaults and never coerces a type. Returns nothing on success.
 *
 * @throws {OcppError} `NotImplemented` if no schema exists for the action,
 * otherwise the code matching the first constraint the payload violates.
 */
export const validate = (action: string, dir: Direction, payload: unknown): void => {
  const validator = validatorFor(action, dir)
  if (validator == null) {
    throw new OcppError(
      'NotImplemented',
      `No OCPP 1.6 schema for action '${action}' (${dir})`,
      { action, dir }
    )
  }
  if (validator(payload)) {
    return
  }
  const errors = validator.errors ?? []
  throw new OcppError(codeFor(errors), describe(action, dir, errors), {
    action,
    dir,
    errors,
  })
}
