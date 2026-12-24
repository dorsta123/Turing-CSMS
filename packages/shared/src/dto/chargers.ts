import { z } from 'zod'

import { HEARTBEAT_INTERVAL_MAX_S, HEARTBEAT_INTERVAL_MIN_S } from './config-keys.js'

/**
 * An OCPP identity has to survive a URL path segment and a Basic-auth
 * username, which rules out three things:
 *
 * - a `/`, because the identity is the last path segment and a slash would
 *   split it in two
 * - a `:`, because HTTP Basic uses it to separate username from password
 *   (RFC 7617), so a colon in the username makes the credential unparseable
 * - anything needing percent-encoding, because chargers differ on whether
 *   they encode it, and we would then not recognise our own charger
 *
 * The spec's own limit is 20 characters for `chargePointSerialNumber` and
 * similar fields; identities are not length-limited by the spec, but 64 is
 * past anything real and keeps the URL sane.
 */
export const IDENTITY_PATTERN = /^[A-Za-z0-9._~-]{1,64}$/

export const identitySchema = z
  .string()
  .regex(IDENTITY_PATTERN, 'identity must be 1-64 chars of A-Z a-z 0-9 . _ ~ -')

export const createChargerSchema = z.object({
  identity: identitySchema,
  vendor: z.string().max(20).optional(),
  model: z.string().max(20).optional(),
  serialNumber: z.string().max(25).optional(),
  firmwareVersion: z.string().max(50).optional(),
  /**
   * Connectors the operator expects, not counting connector 0. One row per
   * connector is created immediately so the UI has something to show before
   * the charger has ever spoken.
   */
  connectorCount: z.number().int().min(1).max(64).default(1),
  heartbeatIntervalS: z
    .number()
    .int()
    .min(HEARTBEAT_INTERVAL_MIN_S)
    .max(HEARTBEAT_INTERVAL_MAX_S)
    .default(300),
})

export type CreateChargerInput = z.infer<typeof createChargerSchema>

/**
 * The only response that ever carries the auth key.
 *
 * Only a hash is stored, so this value cannot be recovered afterwards. The
 * operator copies it into the charger now or asks for a new one later.
 */
export interface CreatedChargerResponse {
  readonly identity: string
  readonly authKey: string
  readonly websocketUrl: string
}

export const settingsSchema = z.object({
  /**
   * When true, a charger whose identity we do not know is created on first
   * connect as Pending instead of being refused. Convenient in a lab, wrong
   * anywhere else, so it defaults off.
   */
  allowUnknownChargers: z.boolean(),
})

export type Settings = z.infer<typeof settingsSchema>
