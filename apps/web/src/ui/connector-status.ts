import type { ConnectorStatus } from '@turing/shared'

/**
 * A colour for each of the nine statuses a connector can report (§4.9).
 *
 * Grouped by what an operator does about them rather than by the spec's order:
 * green is a connector doing its job, amber is one waiting on a person or a
 * car, red is one that needs attention, grey is one that is out of service or
 * has never said anything at all.
 *
 * `null` is a connector we created from the operator's expected count and that
 * the charger has not yet reported on — which is different from `Unavailable`,
 * and has to look different.
 */
export const CONNECTOR_COLOURS: Record<ConnectorStatus, string> = {
  Available: 'bg-emerald-100 text-emerald-800 ring-emerald-200',
  Preparing: 'bg-sky-100 text-sky-800 ring-sky-200',
  Charging: 'bg-emerald-600 text-white ring-emerald-700',
  SuspendedEVSE: 'bg-amber-100 text-amber-800 ring-amber-200',
  SuspendedEV: 'bg-amber-100 text-amber-800 ring-amber-200',
  Finishing: 'bg-sky-100 text-sky-800 ring-sky-200',
  Reserved: 'bg-violet-100 text-violet-800 ring-violet-200',
  Unavailable: 'bg-neutral-200 text-neutral-700 ring-neutral-300',
  Faulted: 'bg-red-600 text-white ring-red-700',
}

export const UNREPORTED_COLOUR = 'bg-white text-neutral-400 ring-neutral-200'

export const colourFor = (status: ConnectorStatus | null): string =>
  status == null ? UNREPORTED_COLOUR : CONNECTOR_COLOURS[status]

/** What a connector with nothing to report is called on screen. */
export const UNREPORTED_LABEL = 'not reported'

export const labelFor = (status: ConnectorStatus | null): string => status ?? UNREPORTED_LABEL
