import {
  type ChargerRecord,
  type CommandRecord,
  type CsmsEvent,
  TRIGGERABLE_MESSAGES,
  type TriggerableMessage,
} from '@turing/shared'
import { type FormEvent, useRef, useState } from 'react'

import { useCsmsEvents } from '../events/context.js'
import { useSendCommand } from '../query/commands.js'
import { buttonPrimary, card, fieldLabel, input, subtle, wire } from '../ui/styles.js'
import { type Description, Outcome, TONE, responseOf, unanswered } from './CommandOutcome.js'

const PURPOSE: Record<TriggerableMessage, string> = {
  BootNotification: 'Send charger boot information',
  Heartbeat: 'Send heartbeat',
  StatusNotification: 'Report connector status',
  MeterValues: 'Send meter readings',
}

/** The messages that report per connector, and so may name one. */
const PER_CONNECTOR: ReadonlySet<TriggerableMessage> = new Set(['StatusNotification', 'MeterValues'])

/** `''` is "not specified": the request then applies to the charger as a whole. */
type ConnectorChoice = '' | `${number}`

const describe = (command: CommandRecord, message: TriggerableMessage): Description => {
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
const inboundCallAction = (event: CsmsEvent, identity: string): string | undefined => {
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

/**
 * Ask the charger to send one of its own messages now (TriggerMessage, §5.17).
 *
 * Two facts, shown apart (§5.4): whether the charger accepted the trigger, and
 * whether the message it was asked for has since arrived. An Accepted trigger
 * is a promise, and a charger can make it and not keep it.
 *
 * Arrivals are counted from the moment the trigger is sent. The charger may
 * well send the same message unprompted in that window — a Heartbeat on its
 * own schedule — and nothing on the wire tells the two apart, so this says a
 * message arrived, not that the trigger caused it.
 */
export const TriggerMessage = ({ charger }: { charger: ChargerRecord }) => {
  const command = useSendCommand(charger.identity)
  const [message, setMessage] = useState<TriggerableMessage>('StatusNotification')
  const [connector, setConnector] = useState<ConnectorChoice>('')
  const [sent, setSent] = useState<TriggerableMessage | undefined>(undefined)
  const [arrived, setArrived] = useState(0)
  const watching = useRef<TriggerableMessage | undefined>(undefined)

  useCsmsEvents(event => {
    const action = inboundCallAction(event, charger.identity)
    if (action != null && action === watching.current) setArrived(count => count + 1)
  })

  const online = charger.connectionStatus === 'Online'
  const perConnector = PER_CONNECTOR.has(message)
  const connectors = Array.from({ length: charger.connectorCount + 1 }, (_, n) => n)

  const onSubmit = (event: FormEvent) => {
    event.preventDefault()
    watching.current = message
    setSent(message)
    setArrived(0)
    void command.send({
      action: 'TriggerMessage',
      payload: {
        requestedMessage: message,
        ...(perConnector && connector !== '' ? { connectorId: Number(connector) } : {}),
      },
    })
  }

  const accepted =
    command.state.phase === 'done' && responseOf(command.state.command).status === 'Accepted'

  return (
    <section aria-label="Trigger message" className={`${card} p-5`}>
      <h3 className="text-sm font-semibold text-neutral-900">Trigger message</h3>
      <p className={`mt-1 ${subtle}`}>Ask the charger to send one of its messages now.</p>

      <form className="mt-4 space-y-4" onSubmit={onSubmit}>
        <fieldset>
          <legend className={fieldLabel}>Message</legend>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            {TRIGGERABLE_MESSAGES.map(name => (
              <label
                key={name}
                className={`flex cursor-pointer items-start gap-2 rounded-md border px-3 py-2 ${
                  message === name ? 'border-neutral-900' : 'border-neutral-200 hover:border-neutral-300'
                }`}
              >
                <input
                  type="radio"
                  name="requested-message"
                  value={name}
                  checked={message === name}
                  onChange={() => setMessage(name)}
                  className="mt-1"
                />
                <span>
                  <span className={`block ${wire} text-neutral-900`}>{name}</span>
                  <span className="block text-xs text-neutral-500">{PURPOSE[name]}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        {perConnector && (
          <div>
            <label htmlFor="trigger-connector" className={fieldLabel}>
              Connector
            </label>
            <select
              id="trigger-connector"
              className={`${input} mt-1 max-w-64`}
              value={connector}
              onChange={event => setConnector(event.target.value as ConnectorChoice)}
            >
              <option value="">Not specified (whole charger)</option>
              {connectors.map(n => (
                <option key={n} value={String(n)}>
                  {n === 0 ? '0 (charge point)' : `Connector ${n}`}
                </option>
              ))}
            </select>
          </div>
        )}

        <button type="submit" className={buttonPrimary} disabled={!online || command.busy}>
          Trigger
        </button>
      </form>

      <div className="mt-3 space-y-1">
        {sent != null && <Outcome state={command.state} describe={c => describe(c, sent)} />}
        {sent != null && (accepted || arrived > 0) && (
          <p className="text-sm" role="status">
            {arrived === 0 ? (
              <span className={subtle}>Waiting for the charger to send {sent}…</span>
            ) : (
              <span className={TONE.ok}>
                Received {arrived === 1 ? `a ${sent}` : `${arrived} ${sent} messages`} from the charger.
              </span>
            )}
          </p>
        )}
      </div>
    </section>
  )
}
