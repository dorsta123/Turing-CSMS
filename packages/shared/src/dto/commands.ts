import { z } from 'zod'

import type { CommandRecord } from '../domain/records.js'
import { configValueProblem } from './config-keys.js'

/** OCPP 1.6 CiString50Type and CiString500Type: key and value length limits. */
const configKey = z.string().min(1).max(50)

const getConfiguration = z.object({
  action: z.literal('GetConfiguration'),
  payload: z.object({ key: z.array(configKey).min(1).max(50).optional() }).strict(),
})

const changeConfiguration = z.object({
  action: z.literal('ChangeConfiguration'),
  payload: z
    .object({ key: configKey, value: z.string().max(500) })
    .strict()
    .superRefine((payload, ctx) => {
      // Keys whose meaning we know are held to it. HeartbeatInterval matters
      // most: the watchdog and the BootNotification reply both read it, so a
      // value outside what they can use is refused here rather than accepted
      // by the charger and then half-honoured by us.
      const problem = configValueProblem(payload.key, payload.value)
      if (problem != null) {
        ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['value'], message: problem })
      }
    }),
})

/**
 * The messages an operator may ask a charger to send (§5.17).
 *
 * The four whose answers we handle. DiagnosticsStatusNotification and
 * FirmwareStatusNotification are left out until diagnostics and firmware
 * updates exist: triggering them now would only ask the charger to report on
 * something we never started.
 */
export const TRIGGERABLE_MESSAGES = [
  'BootNotification',
  'Heartbeat',
  'StatusNotification',
  'MeterValues',
] as const

export type TriggerableMessage = (typeof TRIGGERABLE_MESSAGES)[number]

const triggerMessage = z.object({
  action: z.literal('TriggerMessage'),
  payload: z
    .object({
      requestedMessage: z.enum(TRIGGERABLE_MESSAGES),
      // Optional: absent means the charge point as a whole. 0 is the charge
      // point too, for the messages that report per connector.
      connectorId: z.number().int().min(0).max(64).optional(),
    })
    .strict(),
})

/**
 * Ask a charger to begin a charge (§5.12).
 *
 * `connectorId` is optional and omitting it leaves the choice to the charge
 * point, which is the honest default: a free socket is something it knows and
 * we do not. 0 is excluded deliberately — the charge point as a whole cannot
 * deliver power, so a transaction cannot start there.
 *
 * `chargingProfile` is not accepted. Smart charging is out of scope, and a
 * profile we pass through but never reason about would be a promise we do not
 * keep.
 */
const remoteStartTransaction = z.object({
  action: z.literal('RemoteStartTransaction'),
  payload: z
    .object({
      idTag: z.string().min(1).max(20),
      connectorId: z.number().int().min(1).max(64).optional(),
    })
    .strict(),
})

/**
 * Ask a charger to end a charge (§5.13).
 *
 * The transaction id is the whole payload, and it is required: a stop that
 * names nothing would be a request to end whichever session the charger felt
 * like ending.
 *
 * This is the one command that always waits for a human (see the server's
 * approval policy). Ending a charge is felt by whoever is taking it and cannot
 * be undone by sending the opposite command.
 */
const remoteStopTransaction = z.object({
  action: z.literal('RemoteStopTransaction'),
  payload: z.object({ transactionId: z.number().int().positive() }).strict(),
})

/**
 * A command an operator may send to a charger.
 *
 * A closed list of actions rather than any OCPP action with a schema-checked
 * payload: each action here has had its consequences for our own state thought
 * through (see the server's command effects). The rest arrive with Phase 5.
 */
export const sendCommandSchema = z.discriminatedUnion('action', [
  getConfiguration,
  changeConfiguration,
  triggerMessage,
  remoteStartTransaction,
  remoteStopTransaction,
])

export type SendCommandInput = z.infer<typeof sendCommandSchema>

/** 202: the command is queued. Its outcome arrives as `command.resolved`. */
export interface CommandQueuedResponse {
  readonly commandId: number
}

export interface CommandResponse {
  readonly command: CommandRecord
}

/**
 * Who is agreeing to a command that needs agreeing to.
 *
 * A name, not an identity: there is no login here, and pretending otherwise by
 * deriving the approver from a token we do not check would be worse than
 * recording what the caller said about itself. It is evidence, not proof.
 */
export const approveCommandSchema = z
  .object({ approvedBy: z.string().min(1).max(100).optional() })
  .strict()

export type ApproveCommandInput = z.infer<typeof approveCommandSchema>
