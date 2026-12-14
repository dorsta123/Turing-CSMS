import { WebSocket } from 'ws'

/**
 * A charge point we control completely.
 *
 * The SAP simulator is the realistic fleet, but it will only ever do what a
 * real charger does. This one exists to do what a real charger does *wrong*:
 * present the wrong password, claim another charger's identity, answer
 * NotSupported to everything, go silent mid-sequence, or hang up during a
 * handshake. None of that is reachable with the simulator.
 */

export interface ConnectOptions {
  readonly port: number
  readonly identity: string
  /** Defaults to the identity, which is what a correctly configured charger sends. */
  readonly username?: string
  readonly password?: string
  readonly basePath?: string
  /** Extra path segments between the base path and the identity. */
  readonly extra?: readonly string[]
  /** Pass [] to offer no subprotocol at all. */
  readonly subprotocols?: readonly string[]
  /** Sent verbatim, for the malformed-credential cases. */
  readonly rawAuthorization?: string
}

export interface HandshakeFailure {
  readonly status: number
  readonly headers: Record<string, string | string[] | undefined>
  readonly body: string
}

export class HandshakeRejected extends Error {
  constructor (readonly failure: HandshakeFailure) {
    super(`handshake rejected with ${failure.status}`)
    this.name = 'HandshakeRejected'
  }
}

const authHeader = (options: ConnectOptions): Record<string, string> => {
  if (options.rawAuthorization != null) {
    return { Authorization: options.rawAuthorization }
  }
  if (options.password == null) {
    return {}
  }
  const user = options.username ?? options.identity
  return {
    Authorization: `Basic ${Buffer.from(`${user}:${options.password}`).toString('base64')}`,
  }
}

const urlFor = (options: ConnectOptions): string => {
  const segments = [options.basePath ?? 'ocpp16', ...(options.extra ?? []), options.identity]
  return `ws://127.0.0.1:${options.port}/${segments.join('/')}`
}

/**
 * A charge point session, with the frames it has received and a way to wait
 * for one.
 */
export interface FakeChargePoint {
  readonly socket: WebSocket
  readonly received: unknown[][]
  readonly send: (frame: unknown) => void
  readonly waitFor: (predicate: (frame: unknown[]) => boolean, label?: string) => Promise<unknown[]>
  readonly close: () => Promise<void>
}

/**
 * Open a session, or reject with the HTTP status the server refused with.
 *
 * The status matters as much as the success: a charger that is turned away
 * needs to know whether it was the path, the subprotocol or the password, and
 * asserting on it is how we know the server said so.
 */
export const connectChargePoint = async (options: ConnectOptions): Promise<FakeChargePoint> => {
  const subprotocols = options.subprotocols ?? ['ocpp1.6']
  const socket = new WebSocket(urlFor(options), subprotocols as string[], {
    headers: authHeader(options),
  })

  const received: unknown[][] = []
  socket.on('message', data => {
    received.push(JSON.parse(data.toString()) as unknown[])
  })

  await new Promise<void>((resolve, reject) => {
    socket.once('open', () => {
      resolve()
    })
    // `ws` emits 'unexpected-response' for a handshake the server answered
    // with an HTTP status, which is the whole point of the refusal path.
    socket.once('unexpected-response', (_request, response) => {
      const chunks: Buffer[] = []
      response.on('data', (chunk: Buffer) => chunks.push(chunk))
      response.on('end', () => {
        reject(
          new HandshakeRejected({
            status: response.statusCode ?? 0,
            headers: response.headers,
            body: Buffer.concat(chunks).toString('utf8'),
          })
        )
      })
    })
    socket.once('error', reject)
  })

  const waitFor = async (
    predicate: (frame: unknown[]) => boolean,
    label = 'a matching frame'
  ): Promise<unknown[]> => {
    const deadline = Date.now() + 2000
    for (;;) {
      const found = received.find(predicate)
      if (found != null) return found
      if (Date.now() > deadline) {
        throw new Error(`timed out waiting for ${label}; saw ${JSON.stringify(received)}`)
      }
      await new Promise(resolve => setTimeout(resolve, 5))
    }
  }

  return {
    socket,
    received,
    send: frame => {
      socket.send(typeof frame === 'string' ? frame : JSON.stringify(frame))
    },
    waitFor,
    close: async () => {
      if (socket.readyState === WebSocket.CLOSED) return
      await new Promise<void>(resolve => {
        socket.once('close', () => {
          resolve()
        })
        socket.close()
      })
    },
  }
}

/** Assert-friendly: the failure, or undefined if the handshake succeeded. */
export const expectRefusal = async (
  options: ConnectOptions
): Promise<HandshakeFailure | undefined> => {
  try {
    const charger = await connectChargePoint(options)
    await charger.close()
    return undefined
  } catch (cause) {
    if (cause instanceof HandshakeRejected) {
      return cause.failure
    }
    throw cause
  }
}
