import { afterEach, describe, expect, it } from 'vitest'
import { WebSocket } from 'ws'

import { OcppError } from '../../../apps/server/src/ocpp/errors.js'
import { type Listener } from '../../../apps/server/src/ocpp/listener.js'
import { createCaller } from '../../../apps/server/src/ocpp/outbound.js'
import { PendingCalls } from '../../../apps/server/src/ocpp/pending-calls.js'
import { startOcppServer } from '../../../apps/server/src/ocpp/start.js'
import type { WireLogEntry } from '../../../apps/server/src/ocpp/wire-log.js'

const BOOT = '[2,"b1","BootNotification",{"chargePointVendor":"Turing","chargePointModel":"TC-1"}]'

let listener: Listener | undefined

afterEach(async () => {
  await listener?.close()
  listener = undefined
})

interface Charger {
  readonly socket: WebSocket
  readonly log: WireLogEntry[]
  /** Frames the charger has received, oldest first. */
  readonly received: unknown[][]
  readonly waitFor: (predicate: (frame: unknown[]) => boolean) => Promise<unknown[]>
}

/**
 * Start the real server and connect a client that behaves like a charge point.
 *
 * `probe` supplies an onBooted hook that asks the charger for its
 * configuration, and reports a call that failed. Both are the caller's job:
 * the server makes no outbound call of its own accord, and whoever asked is
 * the only one who knows what a failure means — Phase 1's onboarding writes it
 * to the commands table instead of a log.
 */
const charger = async (
  options: Parameters<typeof startOcppServer>[0] = {},
  probe = false
): Promise<Charger> => {
  const log: WireLogEntry[] = []
  const received: unknown[][] = []
  listener = await startOcppServer({
    port: 0,
    host: '127.0.0.1',
    log: entry => log.push(entry),
    ...(probe
      ? {
          onBooted: (connection, ask) => {
            void ask('GetConfiguration', { key: ['HeartbeatInterval'] }).catch(
              (cause: unknown) => {
                log.push({
                  at: new Date(),
                  identity: connection.identity,
                  direction: 'out',
                  raw: '',
                  action: 'GetConfiguration',
                  outcome: 'dropped',
                  reason: cause instanceof Error ? cause.message : String(cause),
                })
              }
            )
          },
        }
      : {}),
    ...options,
  })
  const socket = await new Promise<WebSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${listener?.port ?? 0}/ocpp16/CS-1`, 'ocpp1.6')
    ws.once('open', () => resolve(ws))
    ws.once('error', reject)
  })
  socket.on('message', data => {
    received.push(JSON.parse(data.toString()) as unknown[])
  })

  const waitFor = async (predicate: (frame: unknown[]) => boolean): Promise<unknown[]> => {
    const deadline = Date.now() + 2000
    for (;;) {
      const found = received.find(predicate)
      if (found != null) return found
      if (Date.now() > deadline) {
        throw new Error(`timed out; saw ${JSON.stringify(received)}`)
      }
      await new Promise(resolve => setTimeout(resolve, 10))
    }
  }

  return { socket, log, received, waitFor }
}

const isGetConfiguration = (frame: unknown[]): boolean => frame[0] === 2 && frame[2] === 'GetConfiguration'


describe('asking a charger something after it boots', () => {
  it('sends GetConfiguration once the BootNotification has been answered', async () => {
    const { socket, waitFor } = await charger({}, true)
    socket.send(BOOT)

    const boot = await waitFor(f => f[0] === 3 && f[1] === 'b1')
    expect(boot[2]).toMatchObject({ status: 'Accepted' })

    const probe = await waitFor(isGetConfiguration)
    expect(probe[3]).toMatchObject({ key: expect.arrayContaining(['HeartbeatInterval']) })
    socket.close()
  })

  it('answers the boot before asking anything', async () => {
    // A charger is only ready to be asked things once it has had its answer.
    const { socket, received, waitFor } = await charger({}, true)
    socket.send(BOOT)
    await waitFor(isGetConfiguration)
    const bootReplyAt = received.findIndex(f => f[1] === 'b1')
    const probeAt = received.findIndex(isGetConfiguration)
    expect(bootReplyAt).toBeLessThan(probeAt)
    socket.close()
  })

  it('uses a fresh 36-character id, not the charger\'s', async () => {
    const { socket, waitFor } = await charger({}, true)
    socket.send(BOOT)
    const probe = await waitFor(isGetConfiguration)
    expect(probe[1]).not.toBe('b1')
    expect(probe[1]).toHaveLength(36)
    socket.close()
  })

  it('asks nothing of its own accord', async () => {
    const { socket, received, waitFor } = await charger()
    socket.send(BOOT)
    await waitFor(f => f[1] === 'b1')
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(received.filter(isGetConfiguration)).toHaveLength(0)
    socket.close()
  })

  it('does not probe after a Heartbeat', async () => {
    const { socket, received, waitFor } = await charger({}, true)
    socket.send('[2,"h1","Heartbeat",{}]')
    await waitFor(f => f[1] === 'h1')
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(received.filter(isGetConfiguration)).toHaveLength(0)
    socket.close()
  })

  it('does not probe when the boot was refused', async () => {
    const { socket, received, waitFor } = await charger({}, true)
    socket.send('[2,"bad","BootNotification",{}]')
    const reply = await waitFor(f => f[1] === 'bad')
    expect(reply[0]).toBe(4)
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(received.filter(isGetConfiguration)).toHaveLength(0)
    socket.close()
  })
})

describe('the answer coming back', () => {
  it('logs the request it sent, with the id it used', async () => {
    const { socket, log, waitFor } = await charger({}, true)
    socket.send(BOOT)
    const probe = await waitFor(isGetConfiguration)
    const sent = log.find(e => e.direction === 'out' && e.action === 'GetConfiguration')
    expect(sent).toBeDefined()
    expect(sent?.messageId).toBe(probe[1])
    expect(sent?.raw).toContain('GetConfiguration')
    socket.close()
  })

  it('logs the reply as matched to our request', async () => {
    const { socket, log, waitFor } = await charger({}, true)
    socket.send(BOOT)
    const probe = await waitFor(isGetConfiguration)
    socket.send(
      JSON.stringify([
        3,
        probe[1],
        { configurationKey: [{ key: 'HeartbeatInterval', readonly: false, value: '300' }] },
      ])
    )
    const deadline = Date.now() + 2000
    while (!log.some(e => e.outcome === 'matched') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(log.some(e => e.outcome === 'matched')).toBe(true)
    socket.close()
  })

  it('logs a reply nobody asked for as ignored', async () => {
    const { socket, log } = await charger()
    socket.send('[3,"never-asked",{"status":"Accepted"}]')
    const deadline = Date.now() + 2000
    while (!log.some(e => e.outcome === 'ignored') && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    const ignored = log.find(e => e.outcome === 'ignored')
    expect(ignored?.reason).toContain('no request was waiting')
    expect(socket.readyState).toBe(WebSocket.OPEN)
    socket.close()
  })

  it('never answers a reply', async () => {
    const { socket, received, waitFor } = await charger({}, true)
    socket.send(BOOT)
    const probe = await waitFor(isGetConfiguration)
    const before = received.length
    socket.send(JSON.stringify([3, probe[1], {}]))
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(received).toHaveLength(before)
    socket.close()
  })

  it('reports a timeout when the charger stays silent', async () => {
    const { socket, log, waitFor } = await charger({ callTimeoutMs: 60 }, true)
    socket.send(BOOT)
    await waitFor(isGetConfiguration)
    const deadline = Date.now() + 2000
    while (!log.some(e => e.reason?.includes('not answered within')) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(log.some(e => e.reason?.includes('not answered within 60 ms'))).toBe(true)
    // The connection survives a charger that simply did not reply.
    expect(socket.readyState).toBe(WebSocket.OPEN)
    socket.close()
  })

  it('survives a reply that arrives after its timeout', async () => {
    const { socket, waitFor } = await charger({ callTimeoutMs: 50 }, true)
    socket.send(BOOT)
    const probe = await waitFor(isGetConfiguration)
    await new Promise(resolve => setTimeout(resolve, 120))
    socket.send(JSON.stringify([3, probe[1], {}]))
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(socket.readyState).toBe(WebSocket.OPEN)
    // Still answering afterwards.
    socket.send('[2,"h9","Heartbeat",{}]')
    expect((await waitFor(f => f[1] === 'h9'))[0]).toBe(3)
    socket.close()
  })
})

describe('refusing to send a bad request', () => {
  it('rejects an action with no schema', async () => {
    const { socket } = await charger()
    const connection = listener?.get('CS-1')
    expect(connection).toBeDefined()
    const ask = createCaller(connection!, new PendingCalls())
    await expect(ask('TeleportVehicle', {})).rejects.toMatchObject({ code: 'NotImplemented' })
    socket.close()
  })

  it('rejects a payload that fails the request schema', async () => {
    const { socket } = await charger()
    const ask = createCaller(listener!.get('CS-1')!, new PendingCalls())
    // RemoteStartTransaction requires idTag.
    await expect(ask('RemoteStartTransaction', {})).rejects.toThrow(OcppError)
    socket.close()
  })

  it('rejects when the charger has gone', async () => {
    const { socket } = await charger()
    const connection = listener!.get('CS-1')!
    const ask = createCaller(connection, new PendingCalls())
    socket.close()
    await new Promise(resolve => setTimeout(resolve, 100))
    await expect(ask('Heartbeat', {})).rejects.toThrow('not connected')
  })
})

describe('when a charger disconnects', () => {
  it('fails what it never answered instead of leaving it hanging', async () => {
    const { socket, log, waitFor } = await charger({ callTimeoutMs: 5000 }, true)
    socket.send(BOOT)
    await waitFor(isGetConfiguration)
    socket.close()
    const deadline = Date.now() + 2000
    while (!log.some(e => e.reason?.includes('disconnected')) && Date.now() < deadline) {
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    expect(log.some(e => e.reason?.includes('CS-1 disconnected'))).toBe(true)
  })
})
