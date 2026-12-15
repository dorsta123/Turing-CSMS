import type { ChargerRecord, ConfigKeyRecord, ConnectorRecord } from '../domain/records.js'
import type { CreatedChargerResponse } from './chargers.js'

/**
 * What each operator endpoint answers with.
 *
 * Declared here, and annotated onto the route handlers, so that the web app's
 * types are the server's types rather than a transcription of them: changing a
 * field now breaks the build on both sides at once instead of breaking a screen
 * at runtime.
 *
 * Every one is an envelope — `{ chargers: [...] }` rather than a bare array —
 * because a top-level array cannot grow a sibling field later without becoming
 * a different response.
 */

export interface ChargerListResponse {
  readonly chargers: readonly ChargerRecord[]
}

/**
 * Everything the detail screen shows, in one round trip.
 *
 * Fetching connectors and configuration separately would render the charger
 * three times per refresh and show three different moments in time.
 */
export interface ChargerDetailResponse {
  readonly charger: ChargerRecord
  readonly connectors: readonly ConnectorRecord[]
  readonly configKeys: readonly ConfigKeyRecord[]
}

/**
 * The answer to both "create this charger" and "give it a new key".
 *
 * One shape for two endpoints because from the operator's side it is one
 * event: here is the key, once, and nowhere else. Only a hash is kept, so a
 * response that omitted it would be the only chance lost.
 */
export interface ChargerWithKeyResponse extends CreatedChargerResponse {
  readonly charger: ChargerRecord
}

export interface ApprovalResponse {
  readonly charger: ChargerRecord
  /**
   * True when the charger was connected and configuration has begun; false
   * when it is approved but has yet to call back. The two look identical in a
   * charger list, so the operator is told which happened.
   */
  readonly onboardingStarted: boolean
}

export interface RejectionResponse {
  readonly charger: ChargerRecord
}
