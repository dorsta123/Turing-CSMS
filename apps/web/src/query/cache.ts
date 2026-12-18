import type { QueryClient } from '@tanstack/react-query'
import type { ChargerDetailResponse, ChargerListResponse, ChargerRecord } from '@turing/shared'

import { queryKeys } from './keys.js'

/**
 * Write a charger we have just been handed into every cache that holds it.
 *
 * Used by both paths that learn of a change — a mutation's response, and the
 * live event stream — so that a charger approved in this tab and one approved
 * in another end up in exactly the same state.
 *
 * A record is written whole rather than merged. The server publishes the whole
 * row for the same reason: merging needs every absent field to mean
 * "unchanged", which a field that was cleared cannot say.
 */
export const putCharger = (client: QueryClient, charger: ChargerRecord): void => {
  let known = false

  client.setQueryData<ChargerListResponse>(queryKeys.chargerList, current => {
    if (current == null) return current
    known = current.chargers.some(held => held.id === charger.id)
    if (!known) return current
    // Spread, so the connectors the response carries alongside survive a
    // charger-only change: dropping them would empty every row's chips.
    return {
      ...current,
      chargers: current.chargers.map(held => (held.id === charger.id ? charger : held)),
    }
  })

  // A charger we have never seen cannot simply be appended: the server decides
  // the list's order, and a row put at the end would sit in the wrong place
  // until the next refetch. Asking for that refetch is both simpler and right.
  if (!known) void client.invalidateQueries({ queryKey: queryKeys.chargerList })

  client.setQueryData<ChargerDetailResponse>(queryKeys.charger(charger.identity), current =>
    current == null ? current : { ...current, charger }
  )
}

/**
 * Note that a connector reported a new status.
 *
 * This refetches rather than patching the connector in place, and the reason is
 * a timestamp: a connector row carries both when the charger says the change
 * happened and when it reached us, and the event carries only the second.
 * Patching would leave a row whose status and timestamp disagreed — so the rows
 * are re-read from the server, which has both.
 *
 * Both the charger and the fleet, because the fleet shows connector chips: the
 * two are invalidated by name rather than by their common `chargers` prefix,
 * which would also refetch every other charger's detail.
 */
export const noteConnectorChange = (client: QueryClient, identity: string): void => {
  void client.invalidateQueries({ queryKey: queryKeys.charger(identity) })
  void client.invalidateQueries({ queryKey: queryKeys.chargerList })
}
