import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Ajv, type ErrorObject, type ValidateFunction } from 'ajv'
import addFormats from 'ajv-formats'

import { OcppError, type OcppErrorCode } from './errors.js'

/** `req` is a CALL payload, `conf` a CALLRESULT payload. */
export type Direction = 'req' | 'conf'

const SCHEMA_DIR = fileURLToPath(new URL('./json-schemas/1.6/', import.meta.url))
const DRAFT_07 = 'http://json-schema.org/draft-07/schema#'
const RESPONSE_SUFFIX = 'Response'

const ajv = new Ajv({
  // The OCA files carry keywords Ajv's strict mode refuses outright
  // (additionalProperties on string subschemas, javaType, and so on).
  strict: false,
  // Report every violation. The operator UI will want the whole list, and a
  // single first-error message is a poor diagnostic for a charger vendor.
  allErrors: true,
  // Ajv's defaults, set explicitly so that turning one on later is a visible
  // decision rather than an accident:
  coerceTypes: false, // "1" must never be accepted where an integer is required
  useDefaults: false, // filling in defaults would mutate the payload
  removeAdditional: false, // unknown fields are rejected, never silently dropped
})

// Without this the 28 `date-time` and 2 `uri` fields are accepted unconditionally
// and Ajv says nothing about it.
addFormats(ajv)

/**
 * OCA publishes these schemas as draft-04 (56 core files, using the pre-2016
 * `id` keyword) and draft-06 (22 security files). Ajv 8 speaks draft-07.
 *
 * The files on disk are redistributed verbatim under CC BY-ND 4.0, which
 * forbids distributing modified copies, so the two declarations are rewritten
 * here in memory instead. Nothing is written back.
 *
 * This is safe for this particular set. The only keyword whose meaning changed
 * between draft-04 and draft-07 is exclusiveMinimum/exclusiveMaximum, which
 * went from boolean to numeric — and no OCPP 1.6 schema uses either. The
 * complete vocabulary in use is: type, properties, required,
 * additionalProperties, enum, maxLength, format, $ref, definitions, items,
 * multipleOf, minItems, additionalItems. All of those are identical across
 * draft-04, draft-06 and draft-07.
 *
 * The rewrite is deliberately NOT recursive. ClearChargingProfile.json defines
 * a *property* called `id`; renaming that would silently change the schema to
 * expect `$id` on the wire.
 */
const toDraft07 = (raw: string): Record<string, unknown> => {
  const schema = JSON.parse(raw) as Record<string, unknown>
  schema.$schema = DRAFT_07
  if (typeof schema.id === 'string' && schema.$id == null) {
    schema.$id = schema.id
    delete schema.id
  }
  return schema
}

/**
 * `Authorize.json` -> Authorize/req, `AuthorizeResponse.json` -> Authorize/conf.
 *
 * Keyed by filename, not by `$id`. The `$id`s follow two different conventions
 * — core files end `...Request`/`...Response`, the 2020 security files end
 * `.req`/`.conf` — so eleven response schemas would never be found by name.
 */
const keyOf = (filename: string): { action: string, dir: Direction } => {
  const stem = filename.slice(0, -'.json'.length)
  return stem.endsWith(RESPONSE_SUFFIX)
    ? { action: stem.slice(0, -RESPONSE_SUFFIX.length), dir: 'conf' }
    : { action: stem, dir: 'req' }
}

const mapKey = (action: string, dir: Direction): string => `${action}:${dir}`

const validators = new Map<string, ValidateFunction>()
const actions = new Set<string>()

// Read the directory rather than listing imports, so that a dropped or added
// schema file changes the count the tests assert on.
for (const file of readdirSync(SCHEMA_DIR).filter(f => f.endsWith('.json')).sort()) {
  const { action, dir } = keyOf(file)
  const key = mapKey(action, dir)
  if (validators.has(key)) {
    throw new Error(`Duplicate OCPP schema for ${key} (from ${file})`)
  }
  validators.set(key, ajv.compile(toDraft07(readFileSync(join(SCHEMA_DIR, file), 'utf8'))))
  actions.add(action)
}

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

/** How many schemas compiled. 78 for OCPP 1.6 core + security. */
export const schemaCount = validators.size

/** Every action with at least one schema, sorted. */
export const knownActions = (): readonly string[] => [...actions].sort()

export const hasSchema = (action: string, dir: Direction): boolean =>
  validators.has(mapKey(action, dir))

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
  const validator = validators.get(mapKey(action, dir))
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
