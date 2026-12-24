import {
  type CommandRecord,
  type CsmsEvent,
  TRIGGERABLE_MESSAGES,
  type TriggerableMessage,
} from '@turing/shared'

import type { RadioCardOption } from '../ui/RadioCards.js'
import { type Description, responseOf, unanswered } from './CommandOutcome.js'

const PURPOSE: Record<TriggerableMessage, string> = {
  BootNotification: 'Send charger boot information',
  Heartbeat: 'Send heartbeat',
  StatusNotification: 'Report connector status',
  MeterValues: 'Send meter readings',
}

export const MESSAGE_OPTIONS: readonly RadioCardOption<TriggerableMessage>[] =
  TRIGGERABLE_MESSAGES.map(name => ({ value: name, label: name, description: PURPOSE[name] }))

/** The messages that report per connector, and so may name one. */
export const PER_CONNECTOR: ReadonlySet<TriggerableMessage> = new Set([
  'StatusNotification',
  'MeterValues',
])

/** `''` is "not specified": the request then applies to the charger as a whole. */
export type ConnectorChoice = '' | `${number}`

export const describeTrigger = (
  command: CommandRecord,
  message: TriggerableMessage,
): Description => {
  const failed = unanswered(command)
  if (failed) return failed
  switch (responseOf(command).status) {
    case 'Accepted':
      return { tone: 'ok', text: `Accepted. The charger agreed to send ${message}.` }
    case 'Rejected':
      return { tone: 'bad', text: 'Rejected by the charger.' }
    case 'NotImplemented':
      return { tone: 'bad', text: `The charger does not implement triggering ${message}.` }
    default:
      return { tone: 'warn', text: 'The charger answered without a status.' }
  }
}

/** The action of an inbound CALL frame, or undefined for anything else. */
export const inboundCallAction = (event: CsmsEvent, identity: string): string | undefined => {
  if (event.type !== 'ocpp.message' || event.identity !== identity || event.direction !== 'in') {
    return undefined
  }
  try {
    const frame: unknown = JSON.parse(event.raw)
    return Array.isArray(frame) && frame[0] === 2 && typeof frame[2] === 'string' ? frame[2] : undefined
  } catch {
    return undefined
  }
}
