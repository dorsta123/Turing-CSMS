import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'

import {
  DEFAULT_BASE_PATH,
  MAX_IDENTITY_LENGTH,
  parseConnectionPath,
} from '../../../apps/server/src/ocpp/connection-path.js'
import type { Connection } from '../../../apps/server/src/ocpp/connections.js'
import {
  DEFAULT_PORT,
  type Listener,
  OCPP16_SUBPROTOCOL,
  startListener,
} from '../../../apps/server/src/ocpp/listener.js'

/** Parse and assert success. */
const parsed = (url: string, basePath?: string): { identity: string, extra: readonly string[] } => {
  const result = parseConnectionPath(url, basePath)
  if (!result.ok) {
    throw new Error(`expected ${url} to parse, got: ${result.reason}`)
  }
  return { identity: result.identity, extra: result.extra }
}

/** Parse and assert failure, returning the reason. */
const refused = (url: string | undefined, basePath?: string): string => {
  const result = parseConnectionPath(url, basePath)
  if (result.ok) {
    throw new Error(`expected ${String(url)} to be refused, got identity ${result.identity}`)
  }
  return result.reason
}

describe('reading the identity out of the path', () => {
  it('takes the last segment', () => {
    expect(parsed('/ocpp16/CS-KEBA-0001').identity).toBe('CS-KEBA-0001')
  })

  it('ignores a query string', () => {
    expect(parsed('/ocpp16/CS-1?token=abc').identity).toBe('CS-1')
  })

  it('ignores a fragment', () => {
    expect(parsed('/ocpp16/CS-1#frag').identity).toBe('CS-1')
  })

  it('tolerates a trailing slash', () => {
    expect(parsed('/ocpp16/CS-1/').identity).toBe('CS-1')
  })

  it('tolerates repeated slashes inside the path', () => {
    expect(parsed('/ocpp16//CS-1').identity).toBe('CS-1')
    expect(parsed('/ocpp16///CS-1').identity).toBe('CS-1')
  })

  it('refuses a target that starts with two slashes', () => {
    // new URL('//ocpp16/CS-1', base) reads 'ocpp16' as the *host*, leaving
    // pathname '/CS-1'. Accepting that would mean the base-path check compared
    // against something other than the path the client actually sent.
    expect(refused('//ocpp16/CS-1')).toContain('origin-form')
    expect(refused('http://elsewhere/ocpp16/CS-1')).toContain('origin-form')
  })

  it('matches the base path regardless of case', () => {
    // Chargers in the field use both spellings and the specification is silent.
    for (const url of ['/ocpp16/CS-1', '/OCPP16/CS-1', '/Ocpp16/CS-1']) {
      expect(parsed(url).identity, url).toBe('CS-1')
    }
  })

  it('accepts segments between the base path and the identity', () => {
    // The SAP simulator's default URL carries an account id in the middle.
    const result = parsed('/OCPP16/5be7fb271014d90008992f06/CS-KEBA-0001')
    expect(result.identity).toBe('CS-KEBA-0001')
    expect(result.extra).toEqual(['5be7fb271014d90008992f06'])
  })

  it('reports no extra segments when there are none', () => {
    expect(parsed('/ocpp16/CS-1').extra).toEqual([])
  })

  it('honours a custom base path', () => {
    expect(parsed('/steve/ocpp/CS-1', '/steve/ocpp').identity).toBe('CS-1')
    expect(refused('/ocpp16/CS-1', '/steve/ocpp')).toContain('does not start with')
  })
})

describe('percent-encoding', () => {
  it('decodes an identity with a space', () => {
    expect(parsed('/ocpp16/CS%20ONE').identity).toBe('CS ONE')
  })

  it('decodes non-ASCII', () => {
    expect(parsed(`/ocpp16/${encodeURIComponent('Ladestation-Ü1')}`).identity).toBe(
      'Ladestation-Ü1'
    )
  })

  it('refuses malformed encoding rather than guessing', () => {
    expect(refused('/ocpp16/CS%ZZ')).toContain('percent-encoding')
  })

  it('refuses an identity that decodes to contain a slash', () => {
    // %2F arrives looking like a legitimate single segment. Decoded it is
    // ambiguous with a real path, and it is the shape traversal takes.
    expect(refused('/ocpp16/CS%2F..%2Fadmin')).toContain('path separator')
    expect(refused('/ocpp16/a%5Cb')).toContain('path separator')
  })

  it('refuses control characters', () => {
    expect(refused('/ocpp16/CS%00')).toContain('control characters')
    expect(refused('/ocpp16/CS%0A')).toContain('control characters')
  })
})

describe('paths that are refused', () => {
  it('refuses a missing path', () => {
    expect(refused(undefined)).toContain('no path')
    expect(refused('')).toContain('no path')
  })

  it('refuses the base path with no identity after it', () => {
    expect(refused('/ocpp16')).toContain('identity')
    expect(refused('/ocpp16/')).toContain('identity')
  })

  it('refuses the wrong base path', () => {
    for (const url of ['/', '/ocpp20/CS-1', '/ws/CS-1', '/ocpp16x/CS-1']) {
      expect(refused(url), url).toContain('does not start with')
    }
  })

  it('refuses an identity over the length cap', () => {
    const tooLong = 'x'.repeat(MAX_IDENTITY_LENGTH + 1)
    expect(refused(`/ocpp16/${tooLong}`)).toContain(String(MAX_IDENTITY_LENGTH))
  })

  it('accepts an identity at exactly the cap', () => {
    const atCap = 'x'.repeat(MAX_IDENTITY_LENGTH)
    expect(parsed(`/ocpp16/${atCap}`).identity).toHaveLength(MAX_IDENTITY_LENGTH)
  })
})

describe('defaults', () => {
  it('uses port 9000 and /ocpp16, as PLAN.md states', () => {
    expect(DEFAULT_PORT).toBe(9000)
    expect(DEFAULT_BASE_PATH).toBe('/ocpp16')
  })
})

// ---------------------------------------------------------------------------
// Everything below opens a real socket on an ephemeral port.
// ---------------------------------------------------------------------------

let listener: Listener | undefined

afterEach(async () => {
  await listener?.close()
  listener = undefined
})

const start = async (options: Parameters<typeof startListener>[0] = {}): Promise<Listener> => {
  listener = await startListener({ port: 0, host: '127.0.0.1', ...options })
  return listener
}

/** Open a client and resolve once it is open, or reject with the HTTP status. */
/** Pass [] for "offer no subprotocol at all". */
const connect = (
  port: number,
  path: string,
  protocols: string | string[] = OCPP16_SUBPROTOCOL
): Promise<WebSocket> =>
  new Promise((resolve, reject) => {
    const client = new WebSocket(`ws://127.0.0.1:${port}${path}`, protocols)
    client.once('open', () => {
      resolve(client)
    })
    client.once('unexpected-response', (_request, response) => {
      client.terminate()
      reject(new Error(`HTTP ${response.statusCode ?? 0}`))
    })
    client.once('error', (error: Error) => {
      reject(error)
    })
  })

const closed = (socket: WebSocket): Promise<number> =>
  new Promise(resolve => {
    socket.once('close', (code: number) => {
      resolve(code)
    })
  })

describe('accepting a charge point', () => {
  it('completes the handshake and echoes ocpp1.6', async () => {
    const server = await start()
    const client = await connect(server.port, '/ocpp16/CS-1')
    // The charger needs to see its protocol named back, or it hangs up.
    expect(client.protocol).toBe(OCPP16_SUBPROTOCOL)
    client.close()
  })

  it('reports the identity and the caller', async () => {
    const seen: Connection[] = []
    const server = await start({ onConnect: c => seen.push(c) })
    const client = await connect(server.port, '/ocpp16/CS-KEBA-0001')
    expect(seen).toHaveLength(1)
    expect(seen[0]?.identity).toBe('CS-KEBA-0001')
    expect(seen[0]?.remoteAddress).toBeTruthy()
    expect(seen[0]?.connectedAt).toBeInstanceOf(Date)
    client.close()
  })

  it('accepts the simulator-shaped path with an account id', async () => {
    const seen: Connection[] = []
    const server = await start({ onConnect: c => seen.push(c) })
    const client = await connect(server.port, '/OCPP16/5be7fb271014d90008992f06/CS-ABB-0002')
    expect(seen[0]?.identity).toBe('CS-ABB-0002')
    expect(seen[0]?.extra).toEqual(['5be7fb271014d90008992f06'])
    client.close()
  })

  it('picks ocpp1.6 when the charger offers several versions', async () => {
    const server = await start()
    const client = await connect(server.port, '/ocpp16/CS-1', ['ocpp1.6', 'ocpp1.5'])
    expect(client.protocol).toBe(OCPP16_SUBPROTOCOL)
    client.close()
  })

  it('picks ocpp1.6 even when it is not the charger\'s first choice', async () => {
    const server = await start()
    const client = await connect(server.port, '/ocpp16/CS-1', ['ocpp2.0.1', 'ocpp1.6'])
    expect(client.protocol).toBe(OCPP16_SUBPROTOCOL)
    client.close()
  })
})

describe('turning connections away at the door', () => {
  it('refuses a bad path with 404', async () => {
    const server = await start()
    await expect(connect(server.port, '/nope/CS-1')).rejects.toThrow('HTTP 404')
  })

  it('refuses a path with no identity with 404', async () => {
    const server = await start()
    await expect(connect(server.port, '/ocpp16')).rejects.toThrow('HTTP 404')
  })

  it('refuses a charger offering no subprotocol with 400', async () => {
    const server = await start()
    await expect(connect(server.port, '/ocpp16/CS-1', [])).rejects.toThrow('HTTP 400')
  })

  it('refuses a charger offering only another version with 400', async () => {
    const server = await start()
    await expect(connect(server.port, '/ocpp16/CS-1', ['ocpp2.0.1'])).rejects.toThrow('HTTP 400')
  })

  it('reports why it refused', async () => {
    const reasons: string[] = []
    const server = await start({ onReject: reason => reasons.push(reason) })
    await expect(connect(server.port, '/nope/CS-1')).rejects.toThrow()
    await expect(connect(server.port, '/ocpp16/CS-1', ['ocpp2.0.1'])).rejects.toThrow()
    expect(reasons).toHaveLength(2)
    expect(reasons[0]).toContain('does not start with')
    expect(reasons[1]).toContain('ocpp2.0.1')
    expect(reasons[1]).toContain('supported')
  })

  it('registers nothing it refused', async () => {
    const server = await start()
    await expect(connect(server.port, '/nope/CS-1')).rejects.toThrow()
    expect(server.connections()).toHaveLength(0)
  })

  it('answers plain HTTP with 404 rather than hanging', async () => {
    const server = await start()
    const response = await fetch(`http://127.0.0.1:${server.port}/ocpp16/CS-1`)
    expect(response.status).toBe(404)
    expect(await response.text()).toContain('WebSocket')
  })
})

describe('the list of who is connected', () => {
  it('starts empty', async () => {
    const server = await start()
    expect(server.connections()).toHaveLength(0)
    expect(server.get('CS-1')).toBeUndefined()
  })

  it('holds several chargers at once, each findable by name', async () => {
    const server = await start()
    const clients = await Promise.all([
      connect(server.port, '/ocpp16/CS-1'),
      connect(server.port, '/ocpp16/CS-2'),
      connect(server.port, '/ocpp16/CS-3'),
    ])
    expect(server.connections()).toHaveLength(3)
    expect(server.get('CS-2')?.identity).toBe('CS-2')
    expect(server.get('CS-9')).toBeUndefined()
    for (const client of clients) client.close()
  })

  it('forgets a charger when it disconnects', async () => {
    const gone: string[] = []
    const server = await start({ onDisconnect: c => gone.push(c.identity) })
    const client = await connect(server.port, '/ocpp16/CS-1')
    expect(server.connections()).toHaveLength(1)

    const serverSawClose = new Promise<void>(resolve => {
      const poll = setInterval(() => {
        if (gone.length > 0) {
          clearInterval(poll)
          resolve()
        }
      }, 10)
    })
    client.close()
    await serverSawClose

    expect(gone).toEqual(['CS-1'])
    expect(server.connections()).toHaveLength(0)
  })

  it('replaces an older connection using the same identity', async () => {
    // A charger that reconnects before we noticed the old socket died must not
    // leave two entries, with the stale one winning lookups.
    const server = await start()
    const first = await connect(server.port, '/ocpp16/CS-1')
    const firstClosed = closed(first)
    const second = await connect(server.port, '/ocpp16/CS-1')

    expect(await firstClosed).toBe(1012)
    expect(server.connections()).toHaveLength(1)
    expect(server.get('CS-1')?.socket.readyState).toBe(WebSocket.OPEN)
    second.close()
  })

  it('does not drop the new connection when the old one closes', async () => {
    const server = await start()
    const first = await connect(server.port, '/ocpp16/CS-1')
    const firstClosed = closed(first)
    const second = await connect(server.port, '/ocpp16/CS-1')
    await firstClosed
    // The superseded socket's close must not delete the identity the new one
    // now owns.
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(server.get('CS-1')).toBeDefined()
    second.close()
  })
})

describe('it does not read messages yet', () => {
  it('stays connected and silent when a charger speaks', async () => {
    const server = await start()
    const client = await connect(server.port, '/ocpp16/CS-1')

    let replied = false
    client.on('message', () => {
      replied = true
    })
    client.send('[2,"1","BootNotification",{"chargePointVendor":"T","chargePointModel":"M"}]')
    await new Promise(resolve => setTimeout(resolve, 100))

    // Reading is 0.4's job and replying is 0.5's. The connection must survive
    // being spoken to regardless.
    expect(replied).toBe(false)
    expect(client.readyState).toBe(WebSocket.OPEN)
    expect(server.get('CS-1')).toBeDefined()
    client.close()
  })

  it('survives being sent nonsense', async () => {
    const server = await start()
    const client = await connect(server.port, '/ocpp16/CS-1')
    client.send('not json at all')
    client.send('')
    await new Promise(resolve => setTimeout(resolve, 50))
    expect(client.readyState).toBe(WebSocket.OPEN)
    client.close()
  })
})

describe('shutting down', () => {
  it('closes the chargers it was holding', async () => {
    const server = await start()
    const client = await connect(server.port, '/ocpp16/CS-1')
    const clientClosed = closed(client)
    await server.close()
    listener = undefined
    expect(await clientClosed).toBe(1001)
  })

  it('stops accepting afterwards', async () => {
    const server = await start()
    const { port } = server
    await server.close()
    listener = undefined
    await expect(connect(port, '/ocpp16/CS-1')).rejects.toThrow()
  })

  it('can be closed twice without complaint', async () => {
    const server = await start()
    await server.close()
    await expect(server.close()).resolves.toBeUndefined()
    listener = undefined
  })
})

describe('binding', () => {
  it('reports the port it actually got when asked for 0', async () => {
    const server = await start()
    expect(server.port).toBeGreaterThan(0)
    expect(server.port).not.toBe(0)
  })

  it('fails loudly if the port is taken', async () => {
    const first = await start()
    await expect(
      startListener({ port: first.port, host: '127.0.0.1' })
    ).rejects.toThrow()
  })
})
