import type { ConnectorRecord } from '@turing/shared'

import { colourFor, labelFor } from '../ui/connector-status.js'

/**
 * One chip per socket, coloured by what it last reported.
 *
 * The number is inside the chip rather than beside it, because the thing an
 * operator wants from this column is which socket is in trouble, and a colour
 * without a number tells them only that one of them is.
 *
 * The full status is the chip's accessible name as well as its tooltip: a
 * colour is not information to a screen reader, and nine statuses do not
 * survive being reduced to a hue for anyone reading quickly either.
 */
const CHIP =
  'inline-flex size-6 items-center justify-center rounded-md text-xs font-medium ring-1 ring-inset'

export const ConnectorChips = ({ connectors }: { connectors: readonly ConnectorRecord[] }) => {
  if (connectors.length === 0) {
    return <span className="text-xs text-neutral-400">none</span>
  }

  return (
    <span className="inline-flex flex-wrap gap-1">
      {connectors.map(connector => (
        <span
          key={connector.connectorNumber}
          title={`Connector ${connector.connectorNumber}: ${labelFor(connector.status)}`}
          aria-label={`Connector ${connector.connectorNumber}: ${labelFor(connector.status)}`}
          className={`${CHIP} ${colourFor(connector.status)}`}
        >
          {connector.connectorNumber}
        </span>
      ))}
    </span>
  )
}
