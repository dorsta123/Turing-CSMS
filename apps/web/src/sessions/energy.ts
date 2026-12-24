/**
 * Watt-hours as an operator reads them.
 *
 * kWh rather than Wh because a session is tens of thousands of Wh and nobody
 * counts in those, and one decimal because the second one is below what a
 * charger's meter is trusted to for billing anyway.
 *
 * A null is the case that matters. It means no figure can be derived — an
 * orphaned session has no start reading — and it is spelled out as a word
 * rather than rendered as 0.0 kWh, which would be indistinguishable from a
 * session that genuinely drew nothing.
 */
export const UNKNOWN_ENERGY = 'Unknown'

export const formatEnergy = (wh: number | null): string =>
  wh == null ? UNKNOWN_ENERGY : `${(wh / 1000).toFixed(1)} kWh`

export const formatPower = (watts: number | null): string =>
  watts == null ? '—' : `${(watts / 1000).toFixed(1)} kW`
