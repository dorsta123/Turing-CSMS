/**
 * Every cache key the app uses, in one place.
 *
 * The list and a detail are siblings under `chargers` rather than the detail
 * being nested under the list key. If a detail key were `['chargers', id]`,
 * then the list key `['chargers']` would be its prefix, and invalidating the
 * list — which happens whenever a charger appears or vanishes — would refetch
 * every charger screen that had ever been opened.
 */
export const queryKeys = {
  chargers: ['chargers'] as const,
  chargerList: ['chargers', 'list'] as const,
  charger: (identity: string) => ['chargers', 'detail', identity] as const,
  sessions: ['sessions'] as const,
  sessionList: ['sessions', 'list'] as const,
  session: (id: number) => ['sessions', 'detail', id] as const,
  settings: ['settings'] as const,
}
