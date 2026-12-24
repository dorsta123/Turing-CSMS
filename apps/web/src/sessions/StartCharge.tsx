import { canStartCharge, type ConnectorRecord } from '@turing/shared'
import { useState } from 'react'

import { useChargers } from '../query/chargers.js'
import { useStartCharge } from '../query/sessions.js'
import { buttonPrimary, card, fieldLabel, input, subtle } from '../ui/styles.js'

/**
 * Ask a charger to begin a charge.
 *
 * Not gated, and deliberately: starting a charge interrupts nobody, and a
 * confirmation step here would teach whoever approves to click through the one
 * that matters — the stop.
 *
 * What it reports back is that the charger was *asked*. A charge beginning is
 * the charger's own StartTransaction arriving afterwards, which may not happen:
 * the socket may be empty, the cable unplugged, the tag refused. Saying "charge
 * started" here would be a claim this screen is in no position to make.
 *
 * What the screen *can* do is not offer a start the charger plainly cannot act
 * on. A connector already charging accepts the request, announces a
 * StartTransaction and abandons it, leaving a session that reads Active for
 * ever; the connector's own status is the only warning of that we get, and it
 * arrives before the mistake rather than after it.
 */
interface Socket {
  readonly connectorNumber: number
  readonly label: string
  readonly startable: boolean
}

/**
 * The sockets a start could name, each with what the charger last said of it.
 *
 * Built from the operator's expected count *and* whatever the charger has
 * reported, so a charger reporting more sockets than were entered is not hidden
 * behind the form. Connector 0 is the charge point rather than a socket and
 * cannot deliver power, so it is never offered.
 *
 * A socket with no report is offered without a status and counted as startable:
 * we have been told nothing about it, and refusing on no evidence would brick a
 * charger that has simply never sent a StatusNotification.
 */
const socketsOf = (
  chargerId: number | undefined,
  connectorCount: number,
  connectors: readonly ConnectorRecord[]
): Socket[] => {
  if (chargerId == null) return []
  const reported = connectors.filter(each => each.chargerId === chargerId && each.connectorNumber > 0)
  const highest = reported.reduce((most, each) => Math.max(most, each.connectorNumber), connectorCount)

  return Array.from({ length: highest }, (_unused, index) => {
    const connectorNumber = index + 1
    const status = reported.find(each => each.connectorNumber === connectorNumber)?.status ?? null
    return {
      connectorNumber,
      label: status == null ? String(connectorNumber) : `${connectorNumber} — ${status}`,
      startable: canStartCharge(status),
    }
  })
}

export const StartCharge = () => {
  const fleet = useChargers()
  const chargers = fleet.data?.chargers ?? []

  const [identity, setIdentity] = useState('')
  const [idTag, setIdTag] = useState('')
  const [picked, setPicked] = useState<number | null>(null)

  const start = useStartCharge()
  const chosen = identity === '' ? chargers[0]?.identity : identity
  const charger = chargers.find(each => each.identity === chosen)

  const options = socketsOf(charger?.id, charger?.connectorCount ?? 0, fleet.data?.connectors ?? [])
  const free = options.filter(option => option.startable)
  // Derived rather than corrected in an effect: the fleet arrives after the
  // first render, and a connector that was free when it was picked can fall
  // busy while the form is open. Either way the choice must stay a free one.
  const connectorId = free.some(option => option.connectorNumber === picked)
    ? picked
    : (free[0]?.connectorNumber ?? null)

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    const tag = idTag.trim()
    // An empty tag is refused here rather than by the server, because the
    // server's 400 would arrive as a validation message about a field the
    // operator can plainly see is blank.
    if (tag === '' || chosen == null || connectorId == null) return
    start.mutate({ identity: chosen, idTag: tag, connectorId })
  }

  return (
    <section aria-label="Start a charge" className={`p-4 ${card}`}>
      <h2 className="text-sm font-semibold text-neutral-900">Start a charge</h2>

      <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={submit}>
        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>Charger</span>
          <select
            className={input}
            value={chosen ?? ''}
            onChange={event => setIdentity(event.target.value)}
          >
            {chargers.map(charger => (
              <option key={charger.identity} value={charger.identity}>
                {charger.identity}
              </option>
            ))}
          </select>
        </label>

        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>Id tag</span>
          <input
            className={input}
            value={idTag}
            onChange={event => setIdTag(event.target.value)}
            placeholder="TAG-A"
          />
        </label>

        <label className="flex flex-col gap-1">
          <span className={fieldLabel}>Connector</span>
          <select
            className={`${input} w-40`}
            value={connectorId ?? ''}
            onChange={event => setPicked(Number(event.target.value))}
          >
            {options.map(option => (
              <option
                key={option.connectorNumber}
                value={option.connectorNumber}
                disabled={!option.startable}
              >
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <button
          type="submit"
          className={buttonPrimary}
          disabled={start.isPending || connectorId == null}
        >
          Start charge
        </button>
      </form>

      {charger != null && options.length > 0 && free.length === 0 && (
        <p className={`mt-3 ${subtle}`}>
          No connector on {charger.identity} is free to begin a charge.
        </p>
      )}

      {start.isSuccess && (
        <p role="status" className={`mt-3 ${subtle}`}>
          Asked {start.variables.identity} to start a charge on connector{' '}
          {start.variables.connectorId}. Whether one begins is the charger&rsquo;s to report.
        </p>
      )}
      {start.isError && <p className="mt-3 text-sm text-red-600">{start.error.message}</p>}
    </section>
  )
}
