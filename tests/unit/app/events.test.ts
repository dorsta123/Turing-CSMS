import type { CsmsEvent } from '@turing/shared'
import Fastify, { type FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { registerApi } from '../../../apps/server/src/api/index.js'
import { type Csms, startCsms } from '../../../apps/server/src/app/csms.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { type FakeChargePoint, connectChargePoint } from '../../helpers/fake-charge-point.js'
import { freshDb } from '../../helpers/db.js'

/**
 * The live stream, over a real socket.
 *
 * The bus and the SSE writer are unit-tested against fakes. This asserts the
 * two are connected to each other and to the things that actually happen —
 * a charger connecting, booting, being approved — and that a browser reading
 * the stream sees them.
 */

let opened: OpenDatabase
let csms: Csms
let app: FastifyInstance
let apiPort: number
let streams: AbortController[]

const BOOT = { chargePointVendor: 'Turing', chargePointModel: 'TC-1' }

beforeEach(async () => {
  opened = freshDb()
  streams = []
  csms = await startCsms({
    db: opened.db,
    ocpp: { port: 0, host: '127.0.0.1', callTimeoutMs: 1_000 },
    sweepEveryMs: 60_000,
  })
  app = Fastify({ forceCloseConnections: true })
  await registerApi(app, {
    ...csms.apiDeps,
    websocketUrlFor: identity => `ws://127.0.0.1/ocpp16/${identity}`,
  })
  await app.listen({ port: 0, host: '127.0.0.1' })
  const address = app.server.address()
  apiPort = typeof address === 'object' && address !== null ? address.port : 0
})

afterEach(async () => {
  for (const stream of streams) stream.abort()
  await app.close()
  await csms.close()
  opened.close()
})

/** Read the SSE stream, collecting events as they arrive. */
const openStream = async (): Promise<{ events: CsmsEvent[], connected: Promise<void> }> => {
  const controller = new AbortController()
  streams.push(controller)
  const events: CsmsEvent[] = []

  const response = await fetch(`http://127.0.0.1:${apiPort}/api/events`, {
    signal: controller.signal,
  })
  expect(response.headers.get('content-type')).toContain('text/event-stream')

  let settle = (): void => undefined
  const connected = new Promise<void>(resolve => {
    settle = resolve
  })

  void (async () => {
    const reader = response.body?.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    for (;;) {
      const chunk = await reader?.read()
      if (chunk == null || chunk.done === true) return
      buffer += decoder.decode(chunk.value, { stream: true })
      const frames = buffer.split('\n\n')
      buffer = frames.pop() ?? ''
      for (const frame of frames) {
        if (frame.startsWith(': connected')) settle()
        if (frame.startsWith('data: ')) {
          events.push(JSON.parse(frame.slice(6)) as CsmsEvent)
        }
      }
    }
  })().catch(() => undefined)

  return { events, connected }
}

const until = async (predicate: () => boolean, label: string): Promise<void> => {
  const deadline = Date.now() + 3000
  while (!predicate() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  if (!predicate()) throw new Error(`timed out waiting for ${label}`)
}

const createCharger = async (identity: string): Promise<string> => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/chargers',
    payload: { identity, connectorCount: 1 },
  })
  return response.json().authKey as string
}

const connect = async (identity: string, password: string): Promise<FakeChargePoint> =>
  await connectChargePoint({ port: csms.listener.port, identity, password })

describe('opening the stream', () => {
  it('says it is connected before anything has happened', async () => {
    // So a browser can tell "connected and quiet" from "not connected".
    const { connected } = await openStream()
    await connected
  })

  it('counts as a subscriber while it is open', async () => {
    await openStream()
    await until(() => csms.bus.subscriberCount() === 1, 'the stream to subscribe')
  })

  it('stops being one when the browser goes away', async () => {
    // Otherwise the bus grows a listener per page load.
    const controller = new AbortController()
    await fetch(`http://127.0.0.1:${apiPort}/api/events`, { signal: controller.signal })
    await until(() => csms.bus.subscriberCount() === 1, 'the stream to subscribe')
    controller.abort()
    await until(() => csms.bus.subscriberCount() === 0, 'the stream to unsubscribe')
  })

  it('serves more than one browser at once', async () => {
    const first = await openStream()
    const second = await openStream()
    await first.connected
    await second.connected
    await createCharger('CS-1')
    await until(() => first.events.length > 0 && second.events.length > 0, 'both to see it')
  })
})

describe('what a browser sees', () => {
  it('a charger being created', async () => {
    const { events, connected } = await openStream()
    await connected
    await createCharger('CS-1')
    await until(() => events.length > 0, 'the created charger')
    expect(events[0]).toMatchObject({
      type: 'charger.updated',
      charger: { identity: 'CS-1', registrationStatus: 'Pending' },
    })
  })

  it('a charger connecting, and the row that follows', async () => {
    const key = await createCharger('CS-1')
    const { events, connected } = await openStream()
    await connected
    const charger = await connect('CS-1', key)
    await until(() => events.some(e => e.type === 'charger.connected'), 'the connection')
    await until(
      () => events.some(e => e.type === 'charger.updated' &&
        e.charger.connectionStatus === 'Online'),
      'the charger to show as online'
    )
    await charger.close()
  })

  it('a charger hanging up', async () => {
    const key = await createCharger('CS-1')
    const { events, connected } = await openStream()
    await connected
    const charger = await connect('CS-1', key)
    await until(() => events.some(e => e.type === 'charger.connected'), 'the connection')
    await charger.close()
    await until(
      () => events.some(e => e.type === 'charger.disconnected' && e.because === 'socket'),
      'the disconnection'
    )
  })

  it('every frame in both directions', async () => {
    const key = await createCharger('CS-1')
    const { events, connected } = await openStream()
    await connected
    const charger = await connect('CS-1', key)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')

    await until(
      () => events.filter(e => e.type === 'ocpp.message').length >= 2,
      'the boot frames'
    )
    const frames = events.filter(e => e.type === 'ocpp.message')
    expect(frames.some(f => f.direction === 'in' && f.action === 'BootNotification')).toBe(true)
    expect(frames.some(f => f.direction === 'out')).toBe(true)
    expect(frames.find(f => f.direction === 'in')?.raw).toContain('BootNotification')
    await charger.close()
  })

  it('a connector reporting its status', async () => {
    const key = await createCharger('CS-1')
    const { events, connected } = await openStream()
    await connected
    const charger = await connect('CS-1', key)
    charger.send([2, 's1', 'StatusNotification', {
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Charging',
    }])
    await charger.waitFor(f => f[1] === 's1')

    await until(
      () => events.some(e => e.type === 'connector.status_changed'),
      'the connector status'
    )
    expect(events.find(e => e.type === 'connector.status_changed')).toMatchObject({
      identity: 'CS-1',
      connectorNumber: 1,
      status: 'Charging',
      errorCode: 'NoError',
    })
    await charger.close()
  })

  it('each call of an onboarding run as it resolves', async () => {
    const key = await createCharger('CS-1')
    const charger = await connect('CS-1', key)
    charger.socket.on('message', data => {
      const frame = JSON.parse(data.toString()) as unknown[]
      if (frame[0] !== 2) return
      const [, messageId, action] = frame as [number, string, string]
      charger.send([3, messageId, action === 'GetConfiguration'
        ? { configurationKey: [{ key: 'HeartbeatInterval', value: '60', readonly: false }] }
        : { status: 'Accepted' }])
    })
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')

    const { events, connected } = await openStream()
    await connected
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })

    await until(
      () => events.some(e => e.type === 'command.resolved' && e.action === 'GetConfiguration'),
      'the first command to resolve'
    )
    const resolved = events.filter(e => e.type === 'command.resolved')
    expect(resolved[0]).toMatchObject({ action: 'GetConfiguration', status: 'Accepted' })
    expect(resolved[0]?.commandId).toBeGreaterThan(0)
    await charger.close()
  })

  it('the charger reaching Accepted at the end of it', async () => {
    const key = await createCharger('CS-1')
    const charger = await connect('CS-1', key)
    charger.socket.on('message', data => {
      const frame = JSON.parse(data.toString()) as unknown[]
      if (frame[0] !== 2) return
      charger.send([3, (frame as [number, string])[1], { status: 'Accepted' }])
    })
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')

    const { events, connected } = await openStream()
    await connected
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })

    await until(
      () => events.some(e => e.type === 'charger.updated' &&
        e.charger.registrationStatus === 'Accepted'),
      'the charger to be accepted'
    )
    await charger.close()
  })

  it('a charger the watchdog gave up on', async () => {
    const key = await createCharger('CS-1')
    const charger = await connect('CS-1', key)
    const { events, connected } = await openStream()
    await connected

    const { chargerRepo } = await import('../../../apps/server/src/db/repo/index.js')
    const row = chargerRepo.findChargerByIdentity(opened.db, 'CS-1')
    chargerRepo.updateCharger(opened.db, row?.id ?? 0, {
      lastSeenAt: new Date(Date.now() - 3_600_000).toISOString(),
    })
    csms.watchdog.sweep()

    await until(
      () => events.some(e => e.type === 'charger.disconnected' && e.because === 'silence'),
      'the watchdog to report it'
    )
    await charger.close()
  })

  it('nothing at all about a charger refused at the handshake', async () => {
    // A stranger at the door is not fleet news; it is a log line.
    const { events, connected } = await openStream()
    await connected
    await expect(connect('CS-unknown', 'guessing')).rejects.toThrow()
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(events).toEqual([])
  })
})
