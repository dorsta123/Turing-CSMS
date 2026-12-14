/** What the listener needs to know about a connection attempt. */
export interface AuthAttempt {
  /** The identity from the URL path, already validated as a path segment. */
  readonly identity: string
  /** The raw Authorization header, exactly as sent. */
  readonly authorization: string | undefined
}

export type AuthDecision =
  | { readonly ok: true; readonly chargerId: number }
  | { readonly ok: false; readonly status: 401; readonly reason: string }

/**
 * Decide whether a charge point may open a session.
 *
 * Async because the real one reads a database. The listener awaits it before
 * completing the handshake, which is the only point at which a charger can be
 * turned away with an HTTP status rather than a WebSocket close frame.
 */
export type Authorizer = (attempt: AuthAttempt) => Promise<AuthDecision> | AuthDecision

/**
 * Let everyone in. The default, and what the Phase 0 tests exercise.
 *
 * Not a security decision: a listener with no authorizer is a listener nobody
 * has configured, and it reports chargerId 0 to make clear no row backs it.
 */
export const allowAll: Authorizer = () => ({ ok: true, chargerId: 0 })

/** The one message every refusal uses, so none of them is a hint. */
export const REFUSED = 'unknown charger or bad credentials'
