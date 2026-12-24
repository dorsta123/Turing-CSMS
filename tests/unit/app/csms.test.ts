import type { FastifyInstance } from 'fastify'
import Fastify from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { registerApi } from '../../../apps/server/src/api/index.js'
import { type Csms, startCsms } from '../../../apps/server/src/app/csms.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, commandRepo, configKeyRepo } from '../../../apps/server/src/db/repo/index.js'
import type { OnboardingReport } from '../../../apps/server/src/onboarding/sequence.js'
import { type FakeChargePoint, connectChargePoint } from '../../helpers/fake-charge-point.js'
import { freshDb } from '../../helpers/db.js'

/**
 * The whole of Phase 1, from a charger's socket to the operator's API.
 *
 * Every part is unit-tested against an in-memory database; this is the test
 * that they are wired to each other at all. It drives the real server over a
 * real socket, with the real authorizer in front of it.
 */

let opened: OpenDatabase
let csms: Csms
let app: FastifyInstance
let reports: OnboardingReport[]
let offline: string[]

const BOOT = {
  chargePointVendor: 'Turing',
  chargePointModel: 'TC-1',
  chargePointSerialNumber: 'SN-1',
  firmwareVersion: '1.0.0',
}

beforeEach(async () => {
  opened = freshDb()
  reports = []
  offline = []
  csms = await startCsms({
    db: opened.db,
    ocpp: { port: 0, host: '127.0.0.1', callTimeoutMs: 1_000 },
    // Long enough that no sweep lands mid-test; the watchdog has its own.
    sweepEveryMs: 60_000,
    events: {
      onOnboardingReport: report => reports.push(report),
      onWentOffline: charger => offline.push(charger.identity),
    },
  })
  app = Fastify()
  await registerApi(app, {
    ...csms.apiDeps,
    websocketUrlFor: identity => `ws://127.0.0.1:${csms.listener.port}/ocpp16/${identity}`,
  })
  await app.ready()
})

afterEach(async () => {
  await app.close()
  await csms.close()
  opened.close()
})

/** Create a charger through the API, as an operator would. */
const createViaApi = async (
  identity: string,
  body: Record<string, unknown> = {}
): Promise<{ authKey: string, id: number }> => {
  const response = await app.inject({
    method: 'POST',
    url: '/api/chargers',
    payload: { identity, ...body },
  })
  expect(response.statusCode).toBe(201)
  return { authKey: response.json().authKey as string, id: response.json().charger.id as number }
}

const connect = async (identity: string, password: string): Promise<FakeChargePoint> =>
  await connectChargePoint({ port: csms.listener.port, identity, password })

/** Answer calls from the server the way a cooperative charger would. */
const beCooperative = (charger: FakeChargePoint): void => {
  charger.socket.on('message', data => {
    const frame = JSON.parse(data.toString()) as unknown[]
    if (frame[0] !== 2) return
    const [, messageId, action] = frame as [number, string, string]
    const payload =
      action === 'GetConfiguration'
        ? {
            configurationKey: [
              { key: 'HeartbeatInterval', value: '60', readonly: false },
              { key: 'MeterValueSampleInterval', value: '30', readonly: false },
            ],
          }
        : { status: 'Accepted' }
    charger.send([3, messageId, payload])
  })
}

const settle = async (predicate: () => boolean, label: string): Promise<void> => {
  const deadline = Date.now() + 3000
  while (!predicate() && Date.now() < deadline) {
    await new Promise(resolve => setTimeout(resolve, 10))
  }
  if (!predicate()) throw new Error(`timed out waiting for ${label}`)
}

describe('a charger joining', () => {
  it('is refused until the operator has created it', async () => {
    // Nothing in the fleet is adopted by default: §5.1.
    await expect(connect('CS-1', 'whatever')).rejects.toMatchObject({ failure: { status: 401 } })
  })

  it('is let in with the key the API issued', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
    await charger.close()
  })

  it('is refused with any other key', async () => {
    await createViaApi('CS-1')
    await expect(connect('CS-1', 'not-the-key')).rejects.toMatchObject({
      failure: { status: 401 },
    })
  })

  it('shows as online in the API as soon as it connects', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS-1' })
    expect(response.json().charger.connectionStatus).toBe('Online')
    await charger.close()
  })

  it('shows as offline again once it hangs up', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    await charger.close()
    await settle(
      () => chargerRepo.findChargerByIdentity(opened.db, 'CS-1')?.connectionStatus === 'Offline',
      'the charger to show as offline'
    )
  })
})

/**
 * A charger that reopens its socket without re-announcing itself.
 *
 * §4.2 asks for a BootNotification when a charge point *starts up*, not on
 * every socket, so a station that reconnects after a network blip or a CSMS
 * restart may simply resume talking. Such a charger is connected, is reported
 * Online, and had until now no command runner at all — every command answered
 * "is not connected" about a charger plainly on the line.
 */
describe('a charger that is talking but has not booted', () => {
  it('can still be sent a command', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)

    // No BootNotification. A StatusNotification is enough to show the socket
    // is live and the charger is listening.
    charger.send([2, 'status-1', 'StatusNotification', {
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Available',
    }])

    const response = await app.inject({
      method: 'POST',
      url: '/api/chargers/CS-1/commands',
      payload: { action: 'GetConfiguration', payload: {} },
    })

    expect(response.statusCode).toBe(202)
    await charger.close()
  })
})

describe('a charger that boots', () => {
  it('is told it is Pending, and asked back soon', async () => {
    // §4.2.1: with a status other than Accepted, interval is how long to wait
    // before asking again — a short one, because approval lands on next boot.
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    const reply = (await charger.waitFor(f => f[1] === 'b1')) as [number, string, Record<string, unknown>]
    expect(reply[0]).toBe(3)
    expect(reply[2].status).toBe('Pending')
    expect(reply[2].interval).toBe(30)
    await charger.close()
  })

  it('has what it said written down', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-1')).toMatchObject({
      vendor: 'Turing',
      model: 'TC-1',
      serialNumber: 'SN-1',
      firmwareVersion: '1.0.0',
    })
    await charger.close()
  })

  it('is not configured while it is only Pending', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await new Promise(resolve => setTimeout(resolve, 150))
    // A charger nobody approved is asked nothing.
    expect(charger.received.filter(f => f[0] === 2)).toHaveLength(0)
    expect(reports).toEqual([])
    await charger.close()
  })
})

describe('approving a charger that is on the line', () => {
  const approveAndWait = async (identity: string): Promise<void> => {
    const response = await app.inject({ method: 'POST', url: `/api/chargers/${identity}/approve` })
    expect(response.statusCode).toBe(200)
    expect(response.json().onboardingStarted).toBe(true)
    await settle(() => reports.length > 0, 'the onboarding run to finish')
  }

  it('configures it there and then', async () => {
    const { authKey } = await createViaApi('CS-1', { connectorCount: 2 })
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')

    await approveAndWait('CS-1')

    expect(reports[0]?.outcome).toBe('onboarded')
    const actions = charger.received.filter(f => f[0] === 2).map(f => f[2])
    expect(actions[0]).toBe('GetConfiguration')
    expect(actions).toContain('ChangeConfiguration')
    // Connector 0 and both sockets.
    expect(actions.filter(a => a === 'TriggerMessage')).toHaveLength(3)
    await charger.close()
  })

  it('stores what the charger reported about itself', async () => {
    const { authKey, id } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await approveAndWait('CS-1')
    expect(configKeyRepo.listConfigKeys(opened.db, id).map(k => k.key).sort())
      .toEqual(['HeartbeatInterval', 'MeterValueSampleInterval'])
    await charger.close()
  })

  it('records every call of the run against it', async () => {
    const { authKey, id } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await approveAndWait('CS-1')
    const run = commandRepo.listOnboardingRun(opened.db, reports[0]?.runId ?? '')
    expect(run.length).toBeGreaterThan(0)
    expect(run.every(c => c.chargerId === id && c.status === 'Accepted')).toBe(true)
    await charger.close()
  })

  it('answers its next boot with Accepted', async () => {
    // Which is the answer that makes a charger stop asking.
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await approveAndWait('CS-1')

    charger.send([2, 'b2', 'BootNotification', BOOT])
    const reply = (await charger.waitFor(f => f[1] === 'b2')) as [number, string, Record<string, unknown>]
    expect(reply[2].status).toBe('Accepted')
    // Its own heartbeat interval, not a retry delay.
    expect(reply[2].interval).toBe(300)
    await charger.close()
  })

  it('does not onboard it again on that boot', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await approveAndWait('CS-1')

    charger.send([2, 'b2', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b2')
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(reports).toHaveLength(1)
    await charger.close()
  })
})

describe('a charger that hangs up', () => {
  it('can no longer be onboarded on the spot', async () => {
    // Its `ask` is gone with the socket. Approving it must report that the
    // work is waiting, not that it was done.
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await charger.close()
    await settle(
      () => chargerRepo.findChargerByIdentity(opened.db, 'CS-1')?.connectionStatus === 'Offline',
      'the charger to show as offline'
    )

    const response = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(response.json().onboardingStarted).toBe(false)
    expect(reports).toEqual([])
  })

  it('is onboarded on its next visit instead', async () => {
    const { authKey } = await createViaApi('CS-1')
    const first = await connect('CS-1', authKey)
    first.send([2, 'b1', 'BootNotification', BOOT])
    await first.waitFor(f => f[1] === 'b1')
    await first.close()
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })

    const again = await connect('CS-1', authKey)
    beCooperative(again)
    again.send([2, 'b2', 'BootNotification', BOOT])
    await again.waitFor(f => f[1] === 'b2')
    await settle(() => reports.length > 0, 'the onboarding run to finish')
    expect(reports[0]?.outcome).toBe('onboarded')
    await again.close()
  })
})

describe('approving a charger that is not connected', () => {
  it('waits for it, then configures it when it calls', async () => {
    const { authKey } = await createViaApi('CS-1')
    const approved = await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    expect(approved.json().onboardingStarted).toBe(false)

    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    await settle(() => reports.length > 0, 'the onboarding run to finish')

    expect(reports[0]?.outcome).toBe('onboarded')
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-1')?.registrationStatus)
      .toBe('Accepted')
    await charger.close()
  })

  it('is answered Pending on the boot that starts the run', async () => {
    // The run begins after that answer has gone out: a charger is only ready
    // to be asked things once it has had one.
    const { authKey } = await createViaApi('CS-1')
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/approve' })
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    const reply = (await charger.waitFor(f => f[1] === 'b1')) as [number, string, Record<string, unknown>]
    expect(reply[2].status).toBe('Pending')
    const bootReplyAt = charger.received.findIndex(f => f[1] === 'b1')
    await settle(() => reports.length > 0, 'the onboarding run to finish')
    const firstCallAt = charger.received.findIndex(f => f[0] === 2)
    expect(bootReplyAt).toBeLessThan(firstCallAt)
    await charger.close()
  })
})

describe('a charger that was refused', () => {
  it('is told so, and is not configured', async () => {
    const { authKey } = await createViaApi('CS-1')
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    const reply = (await charger.waitFor(f => f[1] === 'b1')) as [number, string, Record<string, unknown>]
    expect(reply[2].status).toBe('Rejected')
    expect(reply[2].interval).toBe(300)
    await new Promise(resolve => setTimeout(resolve, 150))
    expect(reports).toEqual([])
    await charger.close()
  })

  it('is still let onto the socket', async () => {
    // Refusing the socket would leave it retrying forever with no idea why:
    // answering its BootNotification is the only way to tell it.
    await createViaApi('CS-1')
    await app.inject({ method: 'POST', url: '/api/chargers/CS-1/reject' })
    const response = await app.inject({ method: 'GET', url: '/api/chargers/CS-1' })
    expect(response.json().charger.registrationStatus).toBe('Rejected')
  })
})

describe('a charger that goes quiet', () => {
  it('is presumed gone by the watchdog', async () => {
    const { authKey, id } = await createViaApi('CS-1', { heartbeatIntervalS: 10 })
    const charger = await connect('CS-1', authKey)
    charger.send([2, 'h1', 'Heartbeat', {}])
    await charger.waitFor(f => f[1] === 'h1')

    // Its socket is still open and it has said nothing for an hour: exactly
    // the case a FIN never arrives for.
    chargerRepo.updateCharger(opened.db, id, {
      lastSeenAt: new Date(Date.now() - 3_600_000).toISOString(),
    })
    expect(csms.watchdog.sweep().map(c => c.identity)).toEqual(['CS-1'])
    expect(offline).toEqual(['CS-1'])
    await charger.close()
  })

  it('is left alone while it is still talking', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    charger.send([2, 'h1', 'Heartbeat', {}])
    await charger.waitFor(f => f[1] === 'h1')
    expect(csms.watchdog.sweep()).toEqual([])
    await charger.close()
  })

  it('counts any frame as a sign of life, not only a heartbeat', async () => {
    const { authKey, id } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    chargerRepo.updateCharger(opened.db, id, { lastSeenAt: '2020-01-01T00:00:00.000Z' })
    charger.send([2, 's1', 'StatusNotification', {
      connectorId: 1,
      errorCode: 'NoError',
      status: 'Available',
    }])
    await charger.waitFor(f => f[1] === 's1')
    expect(csms.watchdog.sweep()).toEqual([])
    await charger.close()
  })
})

describe('the settings an operator can change', () => {
  it('let an unknown charger in once turned on', async () => {
    await expect(connect('CS-new', 'its-own-password')).rejects.toMatchObject({
      failure: { status: 401 },
    })

    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { allowUnknownChargers: true },
    })

    const charger = await connect('CS-new', 'its-own-password')
    // Adopted as Pending, with the password it chose, so it can reconnect.
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-new')).toMatchObject({
      registrationStatus: 'Pending',
    })
    await charger.close()
  })

  it('take effect without a restart', async () => {
    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { allowUnknownChargers: true },
    })
    const first = await connect('CS-a', 'pw-a')
    await first.close()

    await app.inject({
      method: 'PATCH',
      url: '/api/settings',
      payload: { allowUnknownChargers: false },
    })
    await expect(connect('CS-b', 'pw-b')).rejects.toMatchObject({ failure: { status: 401 } })
  })
})

describe('an operator triggering a message', () => {
  const booted = async (): Promise<FakeChargePoint> => {
    const { authKey } = await createViaApi('CS-1', { connectorCount: 2 })
    const charger = await connect('CS-1', authKey)
    beCooperative(charger)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    return charger
  }

  const trigger = async (payload: Record<string, unknown>) =>
    await app.inject({
      method: 'POST',
      url: '/api/chargers/CS-1/commands',
      payload: { action: 'TriggerMessage', payload },
    })

  const commandOf = (id: number) => commandRepo.findCommand(opened.db, id)

  it('asks the charger for exactly that message, on that connector', async () => {
    const charger = await booted()
    const response = await trigger({ requestedMessage: 'StatusNotification', connectorId: 2 })
    expect(response.statusCode).toBe(202)

    const call = await charger.waitFor(f => f[0] === 2 && f[2] === 'TriggerMessage')
    expect(call[3]).toEqual({ requestedMessage: 'StatusNotification', connectorId: 2 })
    await settle(() => commandOf(response.json().commandId)?.status === 'Accepted', 'the trigger to resolve')
    await charger.close()
  })

  it('records a charger that refuses it, in its own words', async () => {
    const { authKey } = await createViaApi('CS-1')
    const charger = await connect('CS-1', authKey)
    charger.send([2, 'b1', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b1')
    charger.socket.on('message', data => {
      const frame = JSON.parse(data.toString()) as unknown[]
      if (frame[0] === 2) charger.send([3, frame[1], { status: 'NotImplemented' }])
    })

    const { commandId } = (await trigger({ requestedMessage: 'MeterValues' })).json()

    await settle(() => commandOf(commandId)?.status !== 'Pending', 'the trigger to resolve')
    expect(JSON.parse(commandOf(commandId)?.responsePayload ?? '{}')).toEqual({ status: 'NotImplemented' })
    await charger.close()
  })

  it('answers the MeterValues the charger then sends', async () => {
    const charger = await booted()
    charger.send([2, 'm1', 'MeterValues', {
      connectorId: 1,
      meterValue: [{ timestamp: '2026-12-18T00:00:00.000Z', sampledValue: [{ value: '1234' }] }],
    }])
    // An empty CALLRESULT, not a NotSupported CALLERROR.
    expect(await charger.waitFor(f => f[1] === 'm1')).toEqual([3, 'm1', {}])
    await charger.close()
  })

  it('keeps one queue when the triggered BootNotification arrives', async () => {
    const charger = await booted()
    const first = (await trigger({ requestedMessage: 'BootNotification' })).json().commandId as number
    await settle(() => commandOf(first)?.status === 'Accepted', 'the trigger to resolve')

    // The charger boots again on the same socket, as it was asked to.
    charger.send([2, 'b2', 'BootNotification', BOOT])
    await charger.waitFor(f => f[1] === 'b2')

    // Commands still reach it, through the runner it already had.
    const second = (await trigger({ requestedMessage: 'Heartbeat' })).json().commandId as number
    await settle(() => commandOf(second)?.status === 'Accepted', 'the second trigger to resolve')
    await charger.close()
  })

  it.each([
    ['a message it may not ask for', { requestedMessage: 'FirmwareStatusNotification' }],
    ['a negative connector', { requestedMessage: 'StatusNotification', connectorId: -1 }],
    ['no message at all', {}],
  ])('refuses %s, and sends nothing', async (_, payload) => {
    const charger = await booted()
    expect((await trigger(payload)).statusCode).toBe(400)
    expect(charger.received.some(f => f[0] === 2 && f[2] === 'TriggerMessage')).toBe(false)
    await charger.close()
  })
})
