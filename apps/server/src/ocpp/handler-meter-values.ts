import type { Handler } from './handlers.js'

/**
 * Acknowledge MeterValues, and do nothing else with them yet.
 *
 * Storing readings and tying them to a transaction is Phase 3. Until then an
 * empty answer — the whole of what MeterValues.conf allows — is still better
 * than NotSupported: a charger refused here may retry the same readings for
 * hours, and an operator who triggered MeterValues would see a refusal for a
 * message the charger sent correctly. The readings themselves are in the frame
 * log, which every inbound message already reaches.
 */
export const meterValuesHandler = (): Handler => () => ({})
