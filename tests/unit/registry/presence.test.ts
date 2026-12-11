import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { chargerAuthorizer } from '../../../apps/server/src/auth/charger-authorizer.js'
import type { OpenDatabase } from '../../../apps/server/src/db/open.js'
import { chargerRepo } from '../../../apps/server/src/db/repo/index.js'
import { type Listener, startListener } from '../../../apps/server/src/ocpp/listener.js'
import { attachSession } from '../../../apps/server/src/ocpp/session.js'
import { registryHandlers } from '../../../apps/server/src/registry/handlers.js'
import { presence, touchOnEveryFrame } from '../../../apps/server/src/registry/presence.js'
import type { WireLogEntry } from '../../../apps/server/src/ocpp/wire-log.js'
import { freshDb, seedCharger, TEST_AUTH_KEY } from '../../helpers/db.js'
import { connectChargePoint, type FakeChargePoint } from '../../helpers/fake-charge-point.js'

let opened: OpenDatabase
let listener: Listener | undefined
let chargerId: number
let log: WireLogEntry[]
let clock: Date
const open: FakeChargePoint[] = []

beforeEach(() => {
  opened = freshDb()
  chargerId = seedCharger(opened, { identity: 'CS-1' }).id
  log = []
  clock = new Date('2026-12-12T13:00:00.000Z')
})

afterEach(async () => {
  for (const charger of open.splice(0)) {
    await charger.close()
  }
  await listener?.close()
  listener = undefined
  opened.close()
})

const now = (): Date => clock

/**
 * A clock that records every read.
 *
 * The inbound frame, our reply, and the reply's outcome entry all pass through
 * the logger in the same instant, so a fixed clock writes the same timestamp
 * for all three and a logger that counted the wrong ones would look exactly
 * like one that counted the right ones. Counting the reads makes the
 * difference visible: one touch per inbound frame, and no more.
 */
const countingClock = (start: string) => {
  const reads: Date[] = []
  let next = new Date(start).getTime()
  const tick = (): Date => {
    const at = new Date(next)
    next += 1000
    reads.push(at)
    return at
  }
  return { tick, reads }
}

/** The whole stack: upgrade, auth, session, registry handlers, presence. */
const listen = async (touchClock?: () => Date): Promise<number> => {
  const tick = touchClock ?? now
  const { onConnect, onDisconnect } = presence({ db: opened.db, now })
  const handlers = registryHandlers({ db: opened.db, now })

  listener = await startListener({
    port: 0,
    host: '127.0.0.1',
    authorize: chargerAuthorizer({ db: opened.db }),
    onConnect: connection => {
      onConnect(connection)
      attachSession(connection, {
        handlers,
        log: touchOnEveryFrame({
          db: opened.db,
          chargerId: connection.chargerId,
          log: entry => log.push(entry),
          now: tick,
        }),
      })
    },
    onDisconnect,
  })
  return listener.port
}

const connect = async (identity = 'CS-1'): Promise<FakeChargePoint> => {
  const charger = await connectChargePoint({
    port: listener?.port ?? 0,
    identity,
    password: TEST_AUTH_KEY,
  })
  open.push(charger)
  return charger
}

const charger = () => chargerRepo.findChargerById(opened.db, chargerId)

describe('a charger with a socket open', () => {
  it('is online as soon as it connects, before it has said anything', async () => {
    await listen()
    await connect()
    expect(charger()?.connectionStatus).toBe('Online')
  })

  it('has a last-seen time from the moment it connected', async () => {
    await listen()
    await connect()
    expect(charger()?.lastSeenAt).toBe('2026-12-12T13:00:00.000Z')
  })
})

describe('a charger whose socket has closed', () => {
  it('is offline', async () => {
    await listen()
    const client = await connect()
    await client.close()
    // The close event has to reach the server before the row is read.
    for (let waited = 0; charger()?.connectionStatus !== 'Offline' && waited < 2000; waited += 5) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(charger()?.connectionStatus).toBe('Offline')
  })

  it('keeps the time we last heard from it', async () => {
    // Disconnecting is not a message, so it must not count as being seen.
    await listen()
    const client = await connect()
    clock = new Date('2026-12-12T13:05:00.000Z')
    client.send([2, '1', 'Heartbeat', {}])
    await client.waitFor(f => f[1] === '1')

    clock = new Date('2026-12-12T14:00:00.000Z')
    await client.close()
    for (let waited = 0; charger()?.connectionStatus !== 'Offline' && waited < 2000; waited += 5) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(charger()?.lastSeenAt).toBe('2026-12-12T13:05:00.000Z')
  })
})

describe('every inbound frame counts as being seen', () => {
  it('a heartbeat does', async () => {
    await listen()
    const client = await connect()
    clock = new Date('2026-12-12T13:10:00.000Z')
    client.send([2, '1', 'Heartbeat', {}])
    // Asserted as a CALLRESULT: a CALLERROR carries the same id, so matching
    // on the id alone would pass even with no Heartbeat handler at all.
    const reply = await client.waitFor(f => f[1] === '1')
    expect(reply[0]).toBe(3)
    expect((reply[2] as { currentTime: string }).currentTime).toBe('2026-12-12T13:10:00.000Z')
    expect(charger()?.lastSeenAt).toBe('2026-12-12T13:10:00.000Z')
  })

  it('a status notification does', async () => {
    await listen()
    const client = await connect()
    clock = new Date('2026-12-12T13:20:00.000Z')
    client.send([2, '1', 'StatusNotification', { connectorId: 1, errorCode: 'NoError', status: 'Available' }])
    expect((await client.waitFor(f => f[1] === '1'))[0]).toBe(3)
    expect(charger()?.lastSeenAt).toBe('2026-12-12T13:20:00.000Z')
  })

  it('an unparseable frame does too, because the charger is clearly alive', async () => {
    // §4 says every inbound frame. A charger sending us rubbish is still a
    // charger that is there, and marking it offline would be wrong.
    await listen()
    const client = await connect()
    clock = new Date('2026-12-12T13:30:00.000Z')
    client.send('not json at all')
    for (let waited = 0; log.length < 2 && waited < 2000; waited += 5) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(charger()?.lastSeenAt).toBe('2026-12-12T13:30:00.000Z')
  })

  it('an action we refuse does too', async () => {
    await listen()
    const client = await connect()
    clock = new Date('2026-12-12T13:40:00.000Z')
    client.send([2, '1', 'MeterValues', { connectorId: 1, meterValue: [] }])
    await client.waitFor(f => f[1] === '1')
    expect(charger()?.lastSeenAt).toBe('2026-12-12T13:40:00.000Z')
  })

  it('but our own reply does not', async () => {
    const { tick, reads } = countingClock('2026-12-12T13:00:00.000Z')
    await listen(tick)
    const client = await connect()
    const before = reads.length

    client.send([2, '1', 'Heartbeat', {}])
    expect((await client.waitFor(f => f[1] === '1'))[0]).toBe(3)

    // One inbound frame, one outbound reply, one outcome entry — and exactly
    // one touch, for the inbound frame.
    expect(log.filter(e => e.direction === 'out' && e.raw.length > 0)).toHaveLength(1)
    expect(reads.length - before).toBe(1)
    expect(charger()?.lastSeenAt).toBe(reads.at(-1)?.toISOString())
  })

  it('and neither does the verdict logged after it', async () => {
    // Outcome-only entries carry no raw text. The frame they refer to has
    // already counted, so counting them again would move last_seen_at past
    // the moment the charger actually spoke.
    const { tick, reads } = countingClock('2026-12-12T13:00:00.000Z')
    await listen(tick)
    const client = await connect()
    const before = reads.length

    // A reply nobody asked for: one inbound frame, then an 'ignored' verdict
    // with no raw text, and no outbound frame at all.
    client.send([3, 'never-asked', {}])
    for (let waited = 0; log.length < 2 && waited < 2000; waited += 5) {
      await new Promise(resolve => setTimeout(resolve, 5))
    }
    expect(log.some(e => e.raw.length === 0 && e.outcome === 'ignored')).toBe(true)
    expect(reads.length - before).toBe(1)
  })

  it('still reaches the logger it wraps', async () => {
    await listen()
    const client = await connect()
    client.send([2, '1', 'Heartbeat', {}])
    await client.waitFor(f => f[1] === '1')
    expect(log.some(e => e.direction === 'in' && e.action === 'Heartbeat')).toBe(true)
  })
})

describe('a session with no charger row behind it', () => {
  it('writes nothing, rather than touching row zero', async () => {
    // chargerId 0 is what an unconfigured listener reports. There is no such
    // row, and an UPDATE against it would be a silent no-op at best.
    listener = await startListener({
      port: 0,
      host: '127.0.0.1',
      onConnect: connection => {
        presence({ db: opened.db, now }).onConnect(connection)
      },
    })
    const client = await connectChargePoint({ port: listener.port, identity: 'CS-1' })
    open.push(client)
    expect(charger()?.connectionStatus).toBe('NeverSeen')
    expect(charger()?.lastSeenAt).toBeNull()
  })
})
