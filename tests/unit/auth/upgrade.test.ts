import { connect } from 'node:net'

import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import type { Authorizer } from '../../../apps/server/src/auth/authorizer.js'
import { chargerAuthorizer } from '../../../apps/server/src/auth/charger-authorizer.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo, settingsRepo } from '../../../apps/server/src/db/repo/index.js'
import { type Listener, startListener } from '../../../apps/server/src/ocpp/listener.js'
import { freshDb, seedCharger, TEST_AUTH_KEY } from '../../helpers/db.js'
import {
  connectChargePoint,
  expectRefusal,
  type FakeChargePoint,
} from '../../helpers/fake-charge-point.js'

let opened: OpenDatabase
let listener: Listener | undefined
let rejections: string[]
const open: FakeChargePoint[] = []

const listen = async (authorize: Authorizer): Promise<number> => {
  rejections = []
  listener = await startListener({
    port: 0,
    host: '127.0.0.1',
    authorize,
    onReject: reason => rejections.push(reason),
  })
  return listener.port
}

const listenWithDb = async (): Promise<number> => listen(chargerAuthorizer({ db: opened.db }))

beforeEach(() => {
  opened = freshDb()
})

afterEach(async () => {
  for (const charger of open.splice(0)) {
    await charger.close()
  }
  await listener?.close()
  listener = undefined
  opened.close()
})

const track = (charger: FakeChargePoint): FakeChargePoint => {
  open.push(charger)
  return charger
}

describe('a charger with the right credentials', () => {
  it('completes the handshake', async () => {
    seedCharger(opened, { identity: 'CS-1' })
    const port = await listenWithDb()
    const charger = track(
      await connectChargePoint({ port, identity: 'CS-1', password: TEST_AUTH_KEY })
    )
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
  })

  it('is on the register, carrying the row it authenticated as', async () => {
    const row = seedCharger(opened, { identity: 'CS-1' })
    const port = await listenWithDb()
    track(await connectChargePoint({ port, identity: 'CS-1', password: TEST_AUTH_KEY }))
    expect(listener?.get('CS-1')?.chargerId).toBe(row.id)
  })

  it('still gets its subprotocol echoed back', async () => {
    seedCharger(opened, { identity: 'CS-1' })
    const port = await listenWithDb()
    const charger = track(
      await connectChargePoint({ port, identity: 'CS-1', password: TEST_AUTH_KEY })
    )
    expect(charger.socket.protocol).toBe('ocpp1.6')
  })

  it('connects through extra path segments, as the SAP simulator does', async () => {
    seedCharger(opened, { identity: 'CS-1' })
    const port = await listenWithDb()
    const charger = track(
      await connectChargePoint({
        port,
        identity: 'CS-1',
        password: TEST_AUTH_KEY,
        basePath: 'OCPP16',
        extra: ['5be7fb271014d90008992f06'],
      })
    )
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
    expect(listener?.get('CS-1')?.extra).toEqual(['5be7fb271014d90008992f06'])
  })
})

describe('a charger that cannot prove who it is', () => {
  beforeEach(() => {
    seedCharger(opened, { identity: 'CS-1' })
  })

  it('gets 401 for the wrong password', async () => {
    const port = await listenWithDb()
    const failure = await expectRefusal({ port, identity: 'CS-1', password: 'wrong' })
    expect(failure?.status).toBe(401)
  })

  it('gets 401 for no credentials at all', async () => {
    const port = await listenWithDb()
    expect((await expectRefusal({ port, identity: 'CS-1' }))?.status).toBe(401)
  })

  it('gets 401 for an unknown identity', async () => {
    const port = await listenWithDb()
    const failure = await expectRefusal({ port, identity: 'CS-GHOST', password: 'anything' })
    expect(failure?.status).toBe(401)
  })

  it('is challenged, so it knows to send credentials', async () => {
    // A 401 without WWW-Authenticate is a dead end rather than a request for
    // credentials (RFC 7235 §3.1), and chargers differ on whether they retry.
    const port = await listenWithDb()
    const failure = await expectRefusal({ port, identity: 'CS-1' })
    expect(failure?.headers['www-authenticate']).toMatch(/^Basic realm=/)
  })

  it('learns nothing from the body about which part was wrong', async () => {
    const port = await listenWithDb()
    const wrongPassword = await expectRefusal({ port, identity: 'CS-1', password: 'wrong' })
    const noSuchCharger = await expectRefusal({ port, identity: 'CS-X', password: 'wrong' })
    expect(wrongPassword?.body).toBe(noSuchCharger?.body)
  })

  it('gets 401 for a malformed Authorization header', async () => {
    const port = await listenWithDb()
    for (const rawAuthorization of [
      'Bearer abc',
      'Basic',
      'Basic !!!not-base64!!!',
      `Basic ${Buffer.from('no-colon-here').toString('base64')}`,
      '',
    ]) {
      const failure = await expectRefusal({ port, identity: 'CS-1', rawAuthorization })
      expect(failure?.status, rawAuthorization).toBe(401)
    }
  })

  it('cannot borrow another charger\'s credentials', async () => {
    seedCharger(opened, { identity: 'CS-2' })
    const port = await listenWithDb()
    const failure = await expectRefusal({
      port,
      identity: 'CS-2',
      username: 'CS-1',
      password: TEST_AUTH_KEY,
    })
    expect(failure?.status).toBe(401)
  })
})

describe('the order the three checks happen in', () => {
  beforeEach(() => {
    seedCharger(opened, { identity: 'CS-1' })
  })

  it('answers 404 for a bad path before looking at credentials', async () => {
    // The path says who is calling, so it cannot be skipped — and a request
    // that is not even for us must not reach the database.
    const port = await listenWithDb()
    const failure = await expectRefusal({ port, identity: 'CS-1', basePath: 'wrong-base' })
    expect(failure?.status).toBe(404)
  })

  it('answers 400 for a bad subprotocol before checking the password', async () => {
    const port = await listenWithDb()
    const failure = await expectRefusal({
      port,
      identity: 'CS-1',
      password: TEST_AUTH_KEY,
      subprotocols: ['ocpp2.0.1'],
    })
    expect(failure?.status).toBe(400)
  })

  it('answers 404 when the path and the subprotocol are both wrong', async () => {
    // Both checks would refuse this. The path is read first because it is the
    // only thing that says who is calling, so 404 is the honest answer.
    const port = await listenWithDb()
    const failure = await expectRefusal({
      port,
      identity: 'CS-1',
      password: TEST_AUTH_KEY,
      basePath: 'wrong-base',
      subprotocols: ['ocpp2.0.1'],
    })
    expect(failure?.status).toBe(404)
  })

  it('does not authenticate a request with no identity in the path', async () => {
    const port = await listenWithDb()
    const failure = await expectRefusal({ port, identity: '', password: TEST_AUTH_KEY })
    expect(failure?.status).toBe(404)
  })
})

describe('what the charger reads in the refusal', () => {
  it('gets the right reason phrase, not just the right code', async () => {
    // A charger's log shows the status line. `401 Bad Request` would be a
    // contradiction for whoever has to read it.
    seedCharger(opened, { identity: 'CS-1' })
    const port = await listenWithDb()

    const raw = connect(port, '127.0.0.1')
    await new Promise<void>(resolve => raw.once('connect', resolve))
    const statusLine = await new Promise<string>(resolve => {
      raw.once('data', chunk => resolve(chunk.toString('utf8').split('\r\n')[0] ?? ''))
      raw.write(
        'GET /ocpp16/CS-1 HTTP/1.1\r\n' +
          `Host: 127.0.0.1:${port}\r\n` +
          'Upgrade: websocket\r\n' +
          'Connection: Upgrade\r\n' +
          'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
          'Sec-WebSocket-Version: 13\r\n' +
          'Sec-WebSocket-Protocol: ocpp1.6\r\n' +
          '\r\n'
      )
    })
    raw.destroy()
    expect(statusLine).toBe('HTTP/1.1 401 Unauthorized')
  })
})

describe('adopting a charger on first contact', () => {
  it('is refused by default', async () => {
    const port = await listenWithDb()
    expect((await expectRefusal({ port, identity: 'CS-LAB', password: 'pw' }))?.status).toBe(401)
    expect(chargerRepo.countChargers(opened.db)).toBe(0)
  })

  it('lets a new charger in when the operator has asked for that', async () => {
    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    const port = await listenWithDb()
    const charger = track(await connectChargePoint({ port, identity: 'CS-LAB', password: 'pw' }))
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
    expect(chargerRepo.findChargerByIdentity(opened.db, 'CS-LAB')).toMatchObject({
      registrationStatus: 'Pending',
    })
  })

  it('reads the setting afresh each time, not once at startup', async () => {
    const port = await listenWithDb()
    expect((await expectRefusal({ port, identity: 'CS-LAB', password: 'pw' }))?.status).toBe(401)

    settingsRepo.writeSettings(opened.db, { allowUnknownChargers: true })
    const charger = track(await connectChargePoint({ port, identity: 'CS-LAB', password: 'pw' }))
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
  })
})

describe('when the authorizer itself goes wrong', () => {
  it('answers 500 rather than taking the listener down', async () => {
    const port = await listen(() => {
      throw new Error('the database is on fire')
    })
    const failure = await expectRefusal({ port, identity: 'CS-1', password: 'pw' })
    expect(failure?.status).toBe(500)
    expect(rejections.join()).toContain('the database is on fire')
  })

  it('keeps serving other chargers afterwards', async () => {
    let fail = true
    const port = await listen(() => {
      if (fail) throw new Error('transient')
      return { ok: true, chargerId: 1 }
    })
    expect((await expectRefusal({ port, identity: 'CS-1', password: 'pw' }))?.status).toBe(500)

    fail = false
    const charger = track(await connectChargePoint({ port, identity: 'CS-1', password: 'pw' }))
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
  })

  it('answers 500 when the authorizer rejects asynchronously', async () => {
    const port = await listen(async () => {
      await Promise.resolve()
      throw new Error('async failure')
    })
    expect((await expectRefusal({ port, identity: 'CS-1', password: 'pw' }))?.status).toBe(500)
  })
})

describe('a slow authorizer', () => {
  it('still completes the handshake once it answers', async () => {
    const port = await listen(async () => {
      await new Promise(resolve => setTimeout(resolve, 120))
      return { ok: true, chargerId: 7 }
    })
    const charger = track(await connectChargePoint({ port, identity: 'CS-1', password: 'pw' }))
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
    expect(listener?.get('CS-1')?.chargerId).toBe(7)
  })

  it('does not register a charger that hung up while it was deciding', async () => {
    // Handing a dead socket to handleUpgrade leaves a Connection nobody can
    // use, and the session machinery would then write into nothing.
    //
    // Driven through a raw socket rather than the `ws` client: the client's
    // connect promise cannot settle while the handshake is still pending, so
    // there is no way to ask it to hang up halfway through.
    let release: (() => void) | undefined
    const port = await listen(
      async () =>
        await new Promise(resolve => {
          release = () => resolve({ ok: true, chargerId: 1 })
        })
    )

    const raw = connect(port, '127.0.0.1')
    await new Promise<void>(resolve => raw.once('connect', resolve))
    raw.write(
      `GET /ocpp16/CS-1 HTTP/1.1\r\n` +
        `Host: 127.0.0.1:${port}\r\n` +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
        'Sec-WebSocket-Version: 13\r\n' +
        'Sec-WebSocket-Protocol: ocpp1.6\r\n' +
        `Authorization: Basic ${Buffer.from('CS-1:pw').toString('base64')}\r\n` +
        '\r\n'
    )

    // Wait until the authorizer has actually been entered, then hang up.
    for (let waited = 0; release == null && waited < 2000; waited += 5) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(release).toBeDefined()
    raw.destroy()
    await new Promise(resolve => setTimeout(resolve, 50))

    release?.()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(listener?.connections()).toHaveLength(0)
    expect(rejections.join()).toContain('disconnected before the handshake')
  })
})

describe('a charger that is reset mid-decision', () => {
  it('is not registered, and does not take the process down', async () => {
    // A reset leaves readableEnded false, so this is the case the socket
    // listeners exist for rather than the synchronous check.
    let release: (() => void) | undefined
    const port = await listen(
      async () =>
        await new Promise(resolve => {
          release = () => resolve({ ok: true, chargerId: 1 })
        })
    )

    const raw = connect(port, '127.0.0.1')
    await new Promise<void>(resolve => raw.once('connect', resolve))
    raw.on('error', () => undefined)
    raw.write(
      'GET /ocpp16/CS-RESET HTTP/1.1\r\n' +
        `Host: 127.0.0.1:${port}\r\n` +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n' +
        'Sec-WebSocket-Version: 13\r\n' +
        'Sec-WebSocket-Protocol: ocpp1.6\r\n' +
        '\r\n'
    )

    for (let waited = 0; release == null && waited < 2000; waited += 5) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(release).toBeDefined()
    raw.resetAndDestroy()
    await new Promise(resolve => setTimeout(resolve, 80))

    release?.()
    await new Promise(resolve => setTimeout(resolve, 100))
    expect(listener?.get('CS-RESET')).toBeUndefined()
  })
})

describe('the listener with no authorizer', () => {
  it('lets everyone in, because nobody has configured it', async () => {
    listener = await startListener({ port: 0, host: '127.0.0.1' })
    const charger = track(await connectChargePoint({ port: listener.port, identity: 'CS-ANY' }))
    expect(charger.socket.readyState).toBe(charger.socket.OPEN)
    expect(listener.get('CS-ANY')?.chargerId).toBe(0)
  })
})
