import type { WebSocket } from 'ws'

export interface Connection {
  readonly identity: string
  /**
   * The chargers row this session authenticated as. 0 when the listener has
   * no authorizer, which is the Phase 0 arrangement and the tests' default.
   */
  readonly chargerId: number
  readonly socket: WebSocket
  readonly remoteAddress: string | undefined
  readonly connectedAt: Date
  /** Path segments between the base path and the identity. Informational. */
  readonly extra: readonly string[]
}

/** Close code used when a newer connection takes over an identity. */
const SUPERSEDED = 1012

/** Close code used when the server itself is going away. */
const GOING_AWAY = 1001

/**
 * Who is on the line, keyed by charge point identity.
 *
 * Lives in memory and dies with the process. Nothing here is persisted; a
 * restart means every charger has to reconnect, which is what chargers already
 * expect from a CSMS.
 */
export class ConnectionRegistry {
  private readonly byIdentity = new Map<string, Connection>()

  /**
   * Register a connection, displacing any older one under the same identity.
   *
   * A charger that reconnects before we noticed the old socket died would
   * otherwise leave two entries under one identity, and the stale one would win
   * lookups. The newest connection is the real one.
   */
  add (connection: Connection): void {
    const previous = this.byIdentity.get(connection.identity)
    if (previous != null && previous.socket !== connection.socket) {
      previous.socket.close(SUPERSEDED, 'superseded by a new connection')
    }
    this.byIdentity.set(connection.identity, connection)
  }

  /**
   * Forget a socket, but only if it still owns its identity.
   *
   * A superseded socket's close event arrives *after* its replacement has
   * registered. Deleting unconditionally would evict the connection that just
   * took over.
   */
  remove (connection: Connection): void {
    if (this.byIdentity.get(connection.identity)?.socket === connection.socket) {
      this.byIdentity.delete(connection.identity)
    }
  }

  get (identity: string): Connection | undefined {
    return this.byIdentity.get(identity)
  }

  all (): readonly Connection[] {
    return [...this.byIdentity.values()]
  }

  /** Close every connection and empty the register. */
  closeAll (): void {
    for (const { socket } of this.byIdentity.values()) {
      socket.close(GOING_AWAY, 'server shutting down')
    }
    this.byIdentity.clear()
  }
}
